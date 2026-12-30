/** Signing in: first run, password, and the code from the authenticator app. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, get, loginSiteKey, post, setCsrf, type TwoStep, type User } from './api';
import { CodeField } from './CodeField';
import { HumanBox, humanToken, type HumanRef } from './HumanBox';
import { ErrorBox, Field, Text, useAsync } from './ui';

/** Shared by sign-in, setup and the authenticator challenge. */
export function Door({ children }: { children: ComponentChildren }) {
  return (
    <div class="login">
      <div class="login-art">
        <a class="brand-admin" href="/"><img class="brand-admin-symbol" src="/brand/trypora-mark.webp" alt="" width="44" height="38" />TryPora</a>
        <div class="login-title">Travel operations</div>
      </div>
      <main>{children}</main>
    </div>
  );
}


export default function Login({ onLogin }: { onLogin: (u: User, t: TwoStep) => void }) {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [ownerEmail, setOwnerEmail] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  /** the password was right: now the code */
  const [step, setStep] = useState<'' | 'app' | 'recovery'>('');
  const [code, setCode] = useState('');
  /** bot protection of this page, when it is on */
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const human: HumanRef = useRef(null);
  const a = useAsync<void>();
  useEffect(() => { loginSiteKey().then(setSiteKey).catch(() => { /* the server asks for it when it is needed */ }); }, []);
  useEffect(() => { get('/setup').then((r) => {
    if (r.needsSetup && r.verifiedSetupEmail) { setOwnerEmail(r.verifiedSetupEmail); setEmail(r.verifiedSetupEmail); }
    setNeedsSetup(r.needsSetup);
  }).catch(() => setNeedsSetup(false)); }, []);
  const submit = (e: Event) => {
    e.preventDefault();
    a.run(async () => {
      if (step) {
        const r = await post('/login/code', { code }).catch((err) => { setCode(''); if ((err as ApiError).code === 'start_again') setStep(''); throw err; });
        setCsrf(r.csrfToken);
        return onLogin(r.user, r.twoStep);
      }
      if (needsSetup) { await post('/setup', { setupToken, email, password }); setNeedsSetup(false); }
      const r = await post('/login', { email, password }, siteKey ? { 'cf-turnstile-response': await humanToken(human) } : undefined).catch((err) => {
        human.current?.then((h) => h.again(), () => {}); // each answer works once
        if ((err as ApiError).code === 'human_check' && !siteKey) loginSiteKey(true).then(setSiteKey).catch(() => {});
        throw err;
      });
      setPassword('');
      if (r.twoStep === true) { setCode(''); return setStep('app'); }
      setCsrf(r.csrfToken);
      onLogin(r.user, r.twoStep);
    });
  };
  return (
    <Door>
      <form class="card" onSubmit={submit}>
        <h1>{step ? 'Enter your code' : needsSetup ? 'Create the super admin' : 'Sign in'}</h1>
        {step && (<>
          <p class="muted">{step === 'app' ? 'Open the authenticator app on your phone and enter the 6 digits for “TryPora Admin”.' : 'Enter one of the recovery codes you saved. Each works once.'}</p>
          <CodeField key={step} value={code} onInput={setCode} recovery={step === 'recovery'} focus />
          <ErrorBox error={a.error} />
          <button class="b primary" disabled={a.busy || code.replace(/[\s-]/g, '').length < (step === 'app' ? 6 : 10)}>{a.busy ? 'Signing in…' : 'Sign in'}</button>
          <div class="row between">
            <button type="button" class="linkish" onClick={() => { a.setError(null); setCode(''); setStep(step === 'app' ? 'recovery' : 'app'); }}>{step === 'app' ? 'Use a recovery code' : 'Use my app'}</button>
            <button type="button" class="linkish" onClick={() => { a.setError(null); setStep(''); }}>Back</button>
          </div>
        </>)}
        {!step && (<>
        {needsSetup && ownerEmail && <p class="muted">Your site owner email is verified. Choose a unique admin password, then pair an authenticator app. Store the recovery codes securely.</p>}
        {needsSetup && !ownerEmail && <p class="muted">First run. Enter the setup token: on your own server it was printed at the end of the install, and is <code>SETUP_TOKEN</code> in <code>deploy/server/.env</code> (show it with <code>sudo grep SETUP_TOKEN deploy/server/.env</code>). On Cloudflare it is the <code>SETUP_TOKEN</code> secret you set.</p>}
        {needsSetup && !ownerEmail && <Field label="Setup token"><Text type="password" value={setupToken} onInput={setSetupToken} /></Field>}
        <Field label="Email"><Text type="email" value={email} disabled={!!ownerEmail && !!needsSetup} onInput={setEmail} autocomplete="username" /></Field>
        <Field label="Password" hint={needsSetup ? 'At least 12 characters' : undefined}><Text type="password" value={password} onInput={setPassword} autocomplete={needsSetup ? 'new-password' : 'current-password'} /></Field>
        {siteKey && <HumanBox siteKey={siteKey} action="login" check={human} />}
        <ErrorBox error={a.error} />
        <button class="b primary" disabled={a.busy}>{a.busy ? 'Signing in…' : needsSetup ? 'Create and sign in' : 'Sign in'}</button>
        </>)}
      </form>
    </Door>
  );
}
