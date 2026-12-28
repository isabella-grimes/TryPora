/** Bot protection: the Cloudflare Turnstile keys, the test that proves them, and where the check is on. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { HumanBox, humanToken, type HumanRef } from './HumanBox';
import { Badge, ErrorBox, Field, fmtDate, Text, Toggle, useAsync } from './ui';

export default function Protection({ user }: { user: User }) {
  const [d, setD] = useState<any>(null);
  const [siteKey, setSiteKey] = useState('');
  const [secret, setSecret] = useState('');
  const [note, setNote] = useState('');
  /** counts the tests: each one starts a new check */
  const [testing, setTesting] = useState(0);
  const check: HumanRef = useRef(null);
  const keys = useAsync<void>(), test = useAsync<void>(), where = useAsync<void>();
  const admin = can(user, 'super_admin');
  const show = (r: any) => { setD(r); setSiteKey(r.setup.siteKey); setSecret(''); };
  useEffect(() => { keys.run(async () => show(await get('/protection'))); }, []);
  useEffect(() => {
    if (!testing) return;
    test.run(async () => {
      try { show(await post('/protection/test', { token: await humanToken(check) })); } finally { setTesting(0); }
    });
  }, [testing]);
  if (!d) return <div><h1>Bot protection</h1><ErrorBox error={keys.error} />{keys.busy && <p class="muted">Loading…</p>}</div>;
  const s = d.setup, host = d.hosts[0], proven = !!s.provenAt, on = s.forms || s.login;
  const changed = siteKey !== s.siteKey || !!secret;
  const save = () => keys.run(async () => {
    setNote('');
    const turnedOff = on;
    show(await put('/protection', { setup: { ...s, siteKey }, ...(secret ? { secret } : {}) }));
    setNote(turnedOff ? 'Saved. The protection is off until you have tested the new keys.' : 'Saved. Now test the keys.');
  });
  const turn = (over: object) => where.run(async () => { setNote(''); show(await put('/protection', { setup: { ...s, ...over } })); });
  return (
    <div>
      <header class="ph">
        <div><h1>Bot protection</h1><p class="muted">Cloudflare Turnstile keeps robots out of your forms. It is free, and most people never notice it.</p></div>
        {d.off ? <Badge tone="warn">Switched off on the server</Badge> : on ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>}
      </header>
      <div class="stack">
        {d.off && <p class="warn-box">The server is set to <code>BOT_CHECK=off</code>, so nothing is checked, whatever is chosen here. Remove that line from its settings when you are done.</p>}
        <form class="card stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h2>1. Keys</h2>
          <ol class="small" style="padding-inline-start:1.2rem;margin:0">
            <li>In Cloudflare, open <a href="https://dash.cloudflare.com/?to=/:account/turnstile" target="_blank" rel="noopener">Turnstile</a> and the widget for <strong>{host}</strong>. If there is none, choose <strong>Add widget</strong>, enter that hostname and keep the mode <strong>Managed</strong>.</li>
            <li>Open its settings, copy the <strong>Site key</strong> and the <strong>Secret key</strong>, paste both here and save.</li>
          </ol>
          <div class="grid g2">
            <Field label="Site key" hint="Public: visitors' browsers use it."><Text mono value={siteKey} disabled={!admin} onInput={(v) => { setSiteKey(v.trim()); setNote(''); }} placeholder="0x4AAAA…" /></Field>
            <Field label="Secret key" hint={d.secret ? <>Saved: <span class="mono">{d.secret}</span>. Type a new one to replace it.</> : 'Stored encrypted. It is never shown again.'}>
              <Text type="password" mono value={secret} disabled={!admin} onInput={(v) => { setSecret(v.trim()); setNote(''); }} placeholder={d.secret ? 'Replace secret key' : 'Paste the secret key'} autocomplete="new-password" />
            </Field>
          </div>
          <ErrorBox error={keys.error} />
          {admin && (
            <div class="row wrap">
              <button class="b primary" disabled={keys.busy || !changed || !siteKey}>Save keys</button>
              {d.secret && <button type="button" class="b ghost danger" disabled={keys.busy} onClick={() => confirm('Remove the secret key? The protection goes off everywhere.') && keys.run(async () => { setNote(''); show(await del('/protection/secret')); })}>Remove secret key</button>}
              {note && !changed && <span class="okmsg" role="status">{note}</span>}
            </div>
          )}
        </form>
        <div class="card stack">
          <h2>2. Test</h2>
          <p class="muted small" style="margin:0">Your browser asks Cloudflare for a check with the site key, and the server confirms it with the secret key. Only keys that passed can be switched on.</p>
          {!!testing && <HumanBox siteKey={s.siteKey} action="setup" check={check} />}
          <div class="row wrap">
            <button type="button" class="b" disabled={!admin || !d.secret || !s.siteKey || changed || test.busy} onClick={() => setTesting(Date.now())}>{test.busy ? 'Testing…' : 'Test the keys'}</button>
            {proven && !test.busy && !test.error && <span class="okmsg" role="status">Both keys work. Tested {fmtDate(s.provenAt)}.</span>}
          </div>
          {changed && <p class="muted small" style="margin:0">Save the keys first.</p>}
          <ErrorBox error={test.error} />
        </div>
        <div class="card stack">
          <h2>3. Where it is on</h2>
          <Toggle checked={s.forms} disabled={!admin || where.busy || (!proven && !s.forms)} onChange={(v) => turn({ forms: v })} label="Booking, tour, visa and service forms, and the instant visa check" />
          <Toggle checked={s.login} disabled={!admin || where.busy || (!proven && !s.login)} onChange={(v) => turn({ login: v })} label="Signing in to this admin panel" />
          {!proven && <p class="muted small" style="margin:0">Test the keys first.</p>}
          <p class="muted small" style="margin:0">If the check ever keeps you out of the admin panel, write <code>BOT_CHECK=off</code> in <code>deploy/server/.env</code> on your server and run <code>docker compose up -d</code> there. That switches it off everywhere.</p>
          <ErrorBox error={where.error} />
        </div>
      </div>
    </div>
  );
}
