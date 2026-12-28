/** Signing in: first run, password, and the code from the authenticator app. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, get, loginSiteKey, post, setCsrf, type TwoStep, type User } from './api';
import { CodeField } from './CodeField';
import { HumanBox, humanToken, type HumanRef } from './HumanBox';
import { ErrorBox, Field, Text, useAsync } from './ui';
import { animateLogoMarks, logoMark } from '../lib/logo-mark';

/** A runway at night, seen from the approach: its lights come on once, from near to far. */
function Runway() {
  const rows = 13;
  return (
    <svg viewBox="0 0 600 224" class="runway" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => {
        const d = 1 / (1 + i * 0.55), y = 14 + 200 * d, r = 0.9 + 5.6 * d, late = { animationDelay: `${0.25 + i * 0.07}s` };
        return (
          <g style={late}>
            {[-1, 1].map((side) => <circle cx={300 + side * 262 * d} cy={y} r={r} class={i === 0 ? 'go' : i > 8 ? 'end' : ''} />)}
            {i === 0 && Array.from({ length: 9 }, (_, k) => <circle cx={300 + (k - 4) * 52.4} cy={y} r={r * 0.8} class="go" />)}
            {i > 0 && <rect x={300 - 5 * d} y={y - 12 * d} width={10 * d} height={26 * d} rx={2 * d} />}
          </g>
        );
      })}
    </svg>
  );
}

/** The frame of every screen before the admin itself. */
export function Door({ children }: { children: ComponentChildren }) {
  useEffect(() => animateLogoMarks(), []);
  return (
    <div class="login lg:grid-cols-[minmax(0,1fr)_minmax(32rem,46%)]">
      <div class="flex flex-col items-center justify-end gap-5 px-6 pt-8 lg:justify-center lg:gap-8 lg:pt-0">
        <span class="w-24 lg:w-72" dangerouslySetInnerHTML={{ __html: logoMark('gold') }} />
        <img class="h-auto w-44 lg:w-80" src="/brand/wordmark-gold-tag.webp" width="480" height="123" alt="GraceLink Travel & Tourism" />
        <div class="hidden w-full max-w-150 lg:block"><Runway /></div>
      </div>
      <main class="grid content-start justify-items-center p-4 pt-7 lg:m-2.5 lg:content-center lg:rounded-xl lg:bg-bg lg:p-8">{children}</main>
    </div>
  );
}

export default function Login({ onLogin }: { onLogin: (u: User, t: TwoStep) => void }) {
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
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
  useEffect(() => { get('/setup').then((r) => setNeedsSetup(r.needsSetup)).catch(() => setNeedsSetup(false)); }, []);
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
          <p class="muted">{step === 'app' ? 'Open the authenticator app on your phone and enter the 6 digits for “GraceLink Admin”.' : 'Enter one of the recovery codes you saved. Each works once.'}</p>
          <CodeField key={step} value={code} onInput={setCode} recovery={step === 'recovery'} focus />
          <ErrorBox error={a.error} />
          <button class="b primary" disabled={a.busy || code.replace(/[\s-]/g, '').length < (step === 'app' ? 6 : 10)}>{a.busy ? 'Signing in…' : 'Sign in'}</button>
          <div class="row between">
            <button type="button" class="linkish" onClick={() => { a.setError(null); setCode(''); setStep(step === 'app' ? 'recovery' : 'app'); }}>{step === 'app' ? 'Use a recovery code' : 'Use my app'}</button>
            <button type="button" class="linkish" onClick={() => { a.setError(null); setStep(''); }}>Back</button>
          </div>
        </>)}
        {!step && (<>
        {needsSetup && <p class="muted">First run. Enter the setup token: on your own server it was printed at the end of the install, and is <code>SETUP_TOKEN</code> in <code>deploy/server/.env</code> (show it with <code>sudo grep SETUP_TOKEN deploy/server/.env</code>). On Cloudflare it is the <code>SETUP_TOKEN</code> secret you set.</p>}
        {needsSetup && <Field label="Setup token"><Text type="password" value={setupToken} onInput={setSetupToken} /></Field>}
        <Field label="Email"><Text type="email" value={email} onInput={setEmail} autocomplete="username" /></Field>
        <Field label="Password" hint={needsSetup ? 'At least 12 characters' : undefined}><Text type="password" value={password} onInput={setPassword} autocomplete={needsSetup ? 'new-password' : 'current-password'} /></Field>
        {siteKey && <HumanBox siteKey={siteKey} action="login" check={human} />}
        <ErrorBox error={a.error} />
        <button class="b primary" disabled={a.busy}>{a.busy ? 'Signing in…' : needsSetup ? 'Create and sign in' : 'Sign in'}</button>
        </>)}
      </form>
    </Door>
  );
}
