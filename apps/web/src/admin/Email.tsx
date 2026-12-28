/** Email: the Cloudflare Email Service connection, which emails go out by themselves, writing one, and what came of each. */
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { SendMail } from './SendMail';
import { Badge, ErrorBox, Field, fmtDate, Text, Toggle, useAsync } from './ui';

const KIND: Record<string, string> = { requested: 'Request received', confirmed: 'Confirmation', pending: 'Waiting for the operator', failed: 'Booking not completed', staff: 'Team alert', message: 'Written by staff', test: 'Test' };
const Out = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noopener">{children}</a>;

export default function Email({ user }: { user: User }) {
  const [d, setD] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const [token, setToken] = useState('');
  const [saved, setSaved] = useState(false);
  const [check, setCheck] = useState<any>(null);
  const [testTo, setTestTo] = useState(user.email);
  const [tested, setTested] = useState('');
  const [log, setLog] = useState<any[]>([]);
  const [failedOnly, setFailedOnly] = useState(false);
  const a = useAsync<void>(), t = useAsync<void>();
  const admin = can(user, 'super_admin'), manager = can(user, 'manager');
  const show = (r: any) => { setD(r); setS(r.setup); };
  const loadLog = async (failed = failedOnly) => { if (manager) setLog((await get(`/mail/log${failed ? '?status=failed' : ''}`)).emails); };
  useEffect(() => { a.run(async () => { show(await get('/mail')); await loadLog(); }); }, []);
  if (!d || !s) return <div><h1>Email</h1><ErrorBox error={a.error} />{a.busy && <p class="muted">Loading…</p>}</div>;
  const set = (over: object) => { setS({ ...s, ...over }); setSaved(false); };
  const changed = !!token || JSON.stringify(s) !== JSON.stringify(d.setup);
  const save = () => a.run(async () => {
    setSaved(false); setCheck(null); setTested('');
    show(await put('/mail', { setup: s, ...(token ? { token } : {}) }));
    setToken(''); setSaved(true);
  });
  return (
    <div>
      <header class="ph">
        <div><h1>Email</h1><p class="muted">Emails to your customers and your team, sent through Cloudflare from your own domain.</p></div>
        {d.via === 'cloudflare' ? <Badge tone="ok">On: through Cloudflare</Badge> : d.via === 'server' ? <Badge tone="info">On: through this server's own mail settings</Badge> : <Badge tone="warn">Not set up: no emails are sent</Badge>}
      </header>
      <ErrorBox error={a.error} />
      <div class="stack">
        <form class="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div class="grid g2">
            <div class="card stack">
              <h2>1. Connect Cloudflare</h2>
              <ol class="small" style="padding-inline-start:1.2rem;margin:0">
                <li>In the <Out href="https://dash.cloudflare.com/">Cloudflare dashboard</Out>, press Ctrl + K (⌘ + K on a Mac), type <strong>Copy account ID</strong> and select it. Paste it below.</li>
                <li>Open <Out href="https://dash.cloudflare.com/profile/api-tokens">API Tokens</Out>, choose <strong>Create Token</strong>, then <strong>Create Custom Token</strong>.</li>
                <li>Give it one permission only: <strong>Account → Email Sending → Edit</strong>. Under Account Resources, choose the account that has your domain.</li>
                <li>Create the token and paste it below. Cloudflare shows it once.</li>
              </ol>
              <Field label="Account ID"><Text mono value={s.accountId} disabled={!admin} onInput={(v) => set({ accountId: v.trim() })} placeholder="32 letters and digits" /></Field>
              <Field label="API token" hint={d.token ? <>Saved: <span class="mono">{d.token}</span>. Type a new one to replace it.</> : 'Stored encrypted. It is never shown again.'}>
                <Text type="password" mono value={token} disabled={!admin} onInput={(v) => { setToken(v.trim()); setSaved(false); }} placeholder={d.token ? 'Replace token' : 'Paste the token'} autocomplete="new-password" />
              </Field>
              {admin && d.token && <div><button type="button" class="b ghost danger sm" disabled={a.busy} onClick={() => confirm('Remove the Cloudflare token? No emails are sent through Cloudflare until you save a new one.') && a.run(async () => { show(await del('/mail/token')); setCheck(null); })}>Remove token</button></div>}
            </div>
            <div class="card stack">
              <h2>2. Addresses</h2>
              <Field label="Customers see it from" hint={`The part after @ must be a domain set up in Cloudflare under Email Sending, such as ${d.domain}.`}><Text type="email" value={s.from} disabled={!admin} onInput={(v) => set({ from: v })} placeholder={`bookings@${d.domain}`} /></Field>
              <Field label="Name next to it"><Text value={s.fromName} disabled={!admin} onInput={(v) => set({ fromName: v })} /></Field>
              <Field label="Answers go to" hint={`A mailbox your team reads. When a customer answers an email, it arrives there. bookings@${d.domain} works too, once Email Routing in Cloudflare forwards it to your mailbox.`}><Text type="email" value={s.replyTo} disabled={!admin} onInput={(v) => set({ replyTo: v })} /></Field>
              <Field label="Team alerts go to" hint={!s.staffEmail && d.staff ? `Empty: ${d.staff} from the server settings is used.` : 'New booking, visa and service requests, and bookings that need a person.'}><Text type="email" value={s.staffEmail} disabled={!admin} onInput={(v) => set({ staffEmail: v })} /></Field>
            </div>
          </div>
          <div class="card stack">
            <h2>3. What is sent</h2>
            <Toggle checked={s.enabled} disabled={!admin} onChange={(v) => set({ enabled: v })} label="Send emails through Cloudflare" />
            <Toggle checked={s.customerRequest} disabled={!admin} onChange={(v) => set({ customerRequest: v })} label="Customer: “We have your booking request”, with the reference and a WhatsApp button" />
            <Toggle checked={s.attachPapers} disabled={!admin} onChange={(v) => set({ attachPapers: v })} label="Customer: attach the confirmation and invoice as PDF when a booking is confirmed" />
            <Toggle checked={s.staffAlerts} disabled={!admin} onChange={(v) => set({ staffAlerts: v })} label="Team: tell us about every new booking, visa and service request" />
            <p class="muted small" style="margin:0">Customers always get an email when a booking is confirmed or could not be completed. If an email does not get through, it is tried again for about 17 hours, and then your team is told.</p>
            {admin && <div class="row"><button class="b primary" disabled={a.busy || !changed}>Save</button>{saved && !changed && <span class="okmsg" role="status">Saved.</span>}</div>}
          </div>
        </form>
        {manager && (
          <div class="card stack">
            <h2>4. Check and test</h2>
            <div class="row wrap">
              <button class="b" disabled={!d.token || changed || t.busy} onClick={() => t.run(async () => { setCheck(null); setCheck(await post('/mail/check')); })}>Check the connection</button>
              {check && (check.ok
                ? <span class={check.anyone ? 'okmsg' : 'warn-box'} role="status">Connected.{check.limit != null ? ` You can send ${check.limit} emails a day${check.sent != null ? `; ${check.sent} used` : ''}.` : ''}{check.anyone ? '' : ' This account may only send to addresses verified in Cloudflare. Sending to customers needs the Workers Paid plan.'}</span>
                : <span class="err inline" role="alert">{check.error}</span>)}
            </div>
            <form class="row wrap" onSubmit={(e) => { e.preventDefault(); t.run(async () => { setTested(''); const r = await post('/mail/test', { to: testTo }); setTested(r.status === 'queued' ? 'Cloudflare has it and is still delivering it.' : 'Sent. Look in the inbox, and in the spam folder.'); await loadLog(); }); }}>
              <input class="grow" type="email" required aria-label="Send a test email to" value={testTo} onInput={(e) => setTestTo((e.target as HTMLInputElement).value)} />
              <button class="b" disabled={!d.via || changed || t.busy}>Send a test email</button>
            </form>
            {changed && <p class="muted small" style="margin:0">Save your changes first.</p>}
            {tested && <p class="okmsg" role="status">{tested}</p>}
            <ErrorBox error={t.error} />
          </div>
        )}
        {manager && d.via && (
          <div class="card stack">
            <h2>Write an email</h2>
            <p class="muted small" style="margin:0">To write to a customer about a booking, open the booking: you can attach the confirmation and invoice there. For customers who asked for something, not for advertising: Cloudflare can block the account for that.</p>
            <SendMail onSent={() => { loadLog(); }} />
          </div>
        )}
        {manager && (
          <div class="card flush">
            <div class="row wrap pad" style="justify-content:space-between"><h2 style="margin:0">Sent emails</h2><Toggle checked={failedOnly} onChange={(v) => { setFailedOnly(v); a.run(() => loadLog(v)); }} label="Only those not sent" /></div>
            <table class="t compact">
              <thead><tr><th>Email</th><th>Result</th></tr></thead>
              <tbody>
                {log.map((e) => (
                  <tr key={e.id}>
                    <td style="overflow-wrap:anywhere">
                      <bdi>{e.subject}</bdi>
                      <div class="small">{e.to_email}</div>
                      <div class="muted small">{KIND[e.kind] ?? e.kind}{e.sent_by ? `, by ${e.sent_by}` : ''}{e.ref && <>, <a href={`#/bookings/${e.booking_id}`}>{e.ref}</a></>}</div>
                      {e.error && <div class="small" style="margin-top:.25rem;color:var(--bad)">{e.error}</div>}
                    </td>
                    <td class="nowrap"><Badge tone={e.status === 'failed' ? 'bad' : e.status === 'queued' ? 'info' : 'ok'}>{e.status === 'failed' ? 'Not sent' : e.status === 'queued' ? 'On its way' : 'Sent'}</Badge><div class="muted small" style="margin-top:.25rem">{fmtDate(e.at)}</div></td>
                  </tr>
                ))}
                {!log.length && <tr><td colSpan={2} class="muted">{failedOnly ? 'Every email was accepted.' : 'No emails yet.'}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
