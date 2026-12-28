/** Backups to a private Cloudflare R2 bucket: connection, recovery key, the nightly switch, the copies, and how to bring one back. */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { del, get, post, put, type User } from './api';
import { CodeField } from './CodeField';
import { Badge, ErrorBox, Field, fmtDate, Num, Text, Toggle, useAsync } from './ui';

const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
interface Again { password: string; code: string }

/** Password and app code once more: whoever sets these two things could take the whole database. */
function AskAgain({ user, twoStep, value, onInput }: { user: User; twoStep: boolean; value: Again; onInput: (v: Again) => void }) {
  return (
    <div class="grid g2">
      <input type="email" class="sr" autocomplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
      <Field label="Your password" hint="To make sure it is you."><Text type="password" value={value.password} onInput={(password) => onInput({ ...value, password })} autocomplete="current-password" /></Field>
      {twoStep && <CodeField label="Code from your app" value={value.code} onInput={(code) => onInput({ ...value, code })} />}
    </div>
  );
}

function RecoveryKey({ recoveryKey, name, onDone, onCancel }: { recoveryKey: string; name: string; onDone: (s: any) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  const [copied, setCopied] = useState(false);
  const a = useAsync<void>();
  const file = `GraceLink recovery key ${name}, for ${location.host}\r\nMade on ${new Date().toISOString().slice(0, 10)}.\r\n\r\n${recoveryKey}\r\n\r\nIt opens the backups whose names end in ${name}. Without it nobody can open them, not even GraceLink or Cloudflare.\r\nKeep it away from the server: in a password manager, or printed in a safe place.\r\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([file], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: `gracelink-recovery-key-${name}.txt` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const plain = (s: string) => s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  const right = plain(typed) === plain(recoveryKey).slice(-8);
  return (
    <form class="stack" onSubmit={(e) => { e.preventDefault(); if (right) a.run(async () => onDone(await post('/backups/key/confirm', { recoveryKey }))); }}>
      <p class="warn-box" style="margin:0">Save this key now. It is shown only this once, and without it nobody can open your backups. Keep it somewhere else than on the server: a password manager, or on paper in a safe place.</p>
      <code class="secret rkey">{recoveryKey}</code>
      <div class="row wrap">
        <button type="button" class="b" onClick={download}>Download</button>
        <button type="button" class="b" onClick={() => navigator.clipboard.writeText(recoveryKey).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <Field label="The last 8 letters and digits, from your saved copy" hint="So that you know your copy is right.">
        <input class="code-in mono" value={typed} maxLength={9} placeholder="XXXX-XXXX" autocomplete="off" spellcheck={false} autocapitalize="characters" onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
      </Field>
      {plain(typed).length >= 8 && !right && <p class="err inline" role="alert" style="margin:0">These are not the last 8 of the key above.</p>}
      <ErrorBox error={a.error} />
      <div class="row"><button class="b primary" disabled={a.busy || !right}>Use this key</button><button type="button" class="b ghost" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

export default function Backups({ user }: { user: User }) {
  const [d, setD] = useState<any>(null);
  const [copies, setCopies] = useState<any[] | null>(null);
  const [form, setForm] = useState({ address: '', id: '', secret: '' });
  const [edit, setEdit] = useState(false);
  const [again, setAgain] = useState<Again>({ password: '', code: '' });
  const [asking, setAsking] = useState(false);
  const [fresh, setFresh] = useState<{ recoveryKey: string; name: string } | null>(null);
  const [days, setDays] = useState(30);
  const load = useAsync<void>(), connect = useAsync<void>(), key = useAsync<void>(), nightly = useAsync<void>(), run = useAsync<void>(), list = useAsync<void>();
  const show = (s: any) => { setD(s); setDays(s.keepDays); };
  const showCopies = () => list.run(async () => setCopies((await get('/backups/copies')).copies));
  useEffect(() => { load.run(async () => show(await get('/backups/state'))); }, []);
  const running = !!d?.runningSince;
  useEffect(() => { if (d?.connection && !running) showCopies(); }, [d?.connection?.address, d?.last?.at, running]);
  // while a copy is made, look every 2 seconds whether it is there
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => get('/backups/state').then(setD, () => {}), 2000);
    return () => clearInterval(t);
  }, [running]);

  const head = (badge?: ComponentChildren) => (
    <header class="ph">
      <div><h1>Backups</h1><p class="muted">Every night, a locked copy of all bookings, customers, invoices and settings goes to your private storage at Cloudflare (R2).</p></div>
      {badge}
    </header>
  );
  if (!d) return <div>{head()}<ErrorBox error={load.error} />{load.busy && <p class="muted">Loading…</p>}</div>;
  if (!d.available) return <div>{head()}<div class="card"><p style="margin:0">This is for GraceLink on your own server. On Cloudflare, the database keeps its own history: see <a href="https://developers.cloudflare.com/d1/reference/time-travel/" target="_blank" rel="noopener">D1 Time Travel</a>.</p></div></div>;

  const ready = !!d.connection && !!d.key, last = d.last;
  const late = d.on && !running && (!last || Date.now() - last.at > 26 * 3600_000);
  const needProof = !d.proven, proofOk = !needProof || (!!again.password && (!d.twoStep || again.code.length >= 6));
  const proof = needProof ? again : {};
  const forget = () => setAgain({ password: '', code: '' });
  const ask = needProof && <AskAgain user={user} twoStep={d.twoStep} value={again} onInput={setAgain} />;
  const start = () => run.run(async () => setD(await post('/backups/run')));
  const save = (over: object) => nightly.run(async () => show(await put('/backups/settings', { on: d.on, keepDays: d.keepDays, ...over })));

  return (
    <div>
      {head(!d.on ? <Badge tone="warn">Off</Badge> : d.error ? <Badge tone="bad">Not working</Badge> : late ? <Badge tone="warn">Late</Badge> : <Badge tone="ok">On</Badge>)}
      <div class="stack">
        {(ready || last) && (
          <div class="card stack">
            <h2>Last backup</h2>
            {last
              ? <p style="margin:0"><strong>{fmtDate(last.at)}</strong>: {many(last.counts.bookings, 'booking')}, {many(last.counts.invoices, 'invoice')}, {many(last.counts.payments, 'payment')}. {size(last.bytes)}, made in {many(Math.max(1, last.seconds), 'second')}. After sending it, the server read it back from Cloudflare and checked it.</p>
              : <p class="muted" style="margin:0">There is no backup yet.</p>}
            {d.error && !running && <p class="err" role="alert" style="margin:0">The last try ({fmtDate(d.triedAt)}) did not work: {d.error}.{d.on ? ' It is tried again every hour.' : ''}</p>}
            {last?.note && <p class="warn-box" style="margin:0">{last.note}</p>}
            <div class="row wrap">
              <button type="button" class="b primary" disabled={!ready || running || run.busy} onClick={start}>{running ? 'Making a backup…' : 'Back up now'}</button>
              {running && <span class="muted small" role="status">You can leave this page.</span>}
            </div>
            <ErrorBox error={run.error} />
          </div>
        )}

        <div class="card stack">
          <div class="row between wrap"><h2>1. Connect your storage</h2>{d.connection && <Badge tone="ok">Connected</Badge>}</div>
          {d.connection && !edit ? (<>
            <p style="margin:0">Bucket <strong>{d.connection.bucket}</strong>, access key <span class="mono">{d.connection.id}</span>.</p>
            <div class="row wrap">
              <button type="button" class="b" onClick={() => { setForm({ address: d.connection.address, id: '', secret: '' }); setEdit(true); }}>Change</button>
              <button type="button" class="b ghost danger" disabled={connect.busy} onClick={() => confirm('Disconnect the storage? No new backups are made. The copies that are there stay.') && connect.run(async () => { show(await del('/backups/connection')); setCopies(null); })}>Disconnect</button>
            </div>
            <ErrorBox error={connect.error} />
          </>) : (
            <form class="stack" onSubmit={(e) => { e.preventDefault(); connect.run(async () => { show(await put('/backups/connection', { ...form, ...proof })); setForm({ address: '', id: '', secret: '' }); forget(); setEdit(false); }); }}>
              <ol class="small" style="padding-inline-start:1.2rem;margin:0">
                <li>In Cloudflare, open <a href="https://dash.cloudflare.com/?to=/:account/r2/overview" target="_blank" rel="noopener">R2</a>. You need a bucket named <strong>{d.suggestedBucket}</strong>. If there is none, create it, and leave public access off.</li>
                <li>On the R2 overview page, under <strong>API Tokens</strong>, choose <strong>Manage</strong>, then <strong>Create Account API token</strong>.</li>
                <li>Permission: <strong>Object Read &amp; Write</strong>. Choose <strong>Apply to specific buckets only</strong> and pick <strong>{d.suggestedBucket}</strong>. Create it.</li>
                <li>The next page shows three values once. Paste them here.</li>
              </ol>
              <Field label="Address (S3 endpoint)" hint="Use the one with .eu. in it if your bucket is in the European Union."><Text mono value={form.address} onInput={(address) => setForm({ ...form, address: address.trim() })} placeholder="https://….r2.cloudflarestorage.com" /></Field>
              <div class="grid g2">
                <Field label="Access Key ID"><Text mono value={form.id} onInput={(id) => setForm({ ...form, id: id.trim() })} autocomplete="off" /></Field>
                <Field label="Secret Access Key" hint="Stored encrypted. It is never shown again."><Text type="password" mono value={form.secret} onInput={(secret) => setForm({ ...form, secret: secret.trim() })} autocomplete="new-password" /></Field>
              </div>
              {ask}
              <ErrorBox error={connect.error} />
              <div class="row wrap">
                <button class="b primary" disabled={connect.busy || !form.address || !form.id || !form.secret || !proofOk}>{connect.busy ? 'Checking…' : 'Check and connect'}</button>
                {edit && <button type="button" class="b ghost" onClick={() => { setEdit(false); connect.setError(null); }}>Cancel</button>}
              </div>
            </form>
          )}
        </div>

        <div class="card stack">
          <div class="row between wrap"><h2>2. Recovery key</h2>{d.key && <Badge tone="ok">Key {d.key.name}</Badge>}</div>
          <p class="muted small" style="margin:0">Every backup is locked before it leaves your server. Only the recovery key opens it, and only you have that key: it is not on the server and not at Cloudflare.</p>
          {fresh ? <RecoveryKey {...fresh} onCancel={() => setFresh(null)} onDone={(s) => { setFresh(null); show(s); }} />
            : asking ? (
              <form class="stack" onSubmit={(e) => { e.preventDefault(); key.run(async () => { setFresh(await post('/backups/key', proof)); setAsking(false); forget(); setD({ ...d, proven: true }); }); }}>
                {ask}
                <ErrorBox error={key.error} />
                <div class="row"><button class="b primary" disabled={key.busy || !proofOk}>Continue</button><button type="button" class="b ghost" onClick={() => { setAsking(false); key.setError(null); }}>Cancel</button></div>
              </form>
            ) : (<>
              {d.key && <p style="margin:0">In use since {fmtDate(d.key.at)}. If you lost it, or somebody else saw it, make a new one: a new backup is then made at once. Older backups still open only with the older key.</p>}
              <div><button type="button" class={`b${d.key ? '' : ' primary'}`} disabled={!d.connection} onClick={() => setAsking(true)}>{d.key ? 'Make a new key' : 'Make the recovery key'}</button></div>
              {!d.connection && <p class="muted small" style="margin:0">Connect your storage first.</p>}
            </>)}
        </div>

        <div class="card stack">
          <h2>3. Every night</h2>
          <Toggle checked={d.on} disabled={nightly.busy || (!ready && !d.on)} onChange={(on) => save({ on })} label="Make a backup every night at 02:00 UTC" />
          <form class="row wrap" style="align-items:flex-end" onSubmit={(e) => { e.preventDefault(); save({ keepDays: days }); }}>
            <Field label="Keep each backup for (days)"><Num value={days} min={14} max={90} onInput={setDays} /></Field>
            <button class="b" disabled={nightly.busy || days === d.keepDays}>Save</button>
          </form>
          <p class="muted small" style="margin:0">Older copies are deleted, but the newest 3 always stay. {d.alerts ? 'If a backup does not work, your team gets an email. ' : ''}Copies also hold passenger details that you have deleted since, until the copy itself is deleted.</p>
          {!d.alerts && <p class="warn-box" style="margin:0">Nobody would hear about a backup that did not work. Set up the team alerts under <a href="#/email">Email</a>.</p>}
          {!ready && <p class="muted small" style="margin:0">Do steps 1 and 2 first.</p>}
          <ErrorBox error={nightly.error} />
        </div>

        {d.connection && (
          <div class="card flush">
            <div class="row wrap pad between"><h2 style="margin:0">Your backups</h2>{!!copies?.length && <span class="muted small">{many(copies.length, 'copy', 'copies')}, {size(copies.reduce((n, c) => n + c.bytes, 0))} together</span>}</div>
            <ErrorBox error={list.error} />
            <table class="t compact">
              <thead><tr><th>Made</th><th>Size</th><th>Opens with</th></tr></thead>
              <tbody>
                {copies?.map((c) => <tr key={c.key}><td class="nowrap">{fmtDate(c.at)}</td><td class="nowrap">{size(c.bytes)}</td><td class="nowrap">Key {c.recoveryKey}</td></tr>)}
                {!copies?.length && !list.error && <tr><td colSpan={3} class="muted">{copies ? 'No backups yet.' : 'Loading…'}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        <div class="card stack">
          <h2>Bring a backup back</h2>
          <p style="margin:0">On your server, in the folder <code>deploy/server</code>, run <code>sudo ./restore.sh</code>. It shows your backups, asks for the recovery key, checks the copy and shows what is in it. Nothing is replaced until you confirm.</p>
          <p class="muted small" style="margin:0">It also works on a new, empty server: run <code>install.sh</code> there first. The copy holds everything GraceLink needs, also the key that opens your saved API keys.</p>
        </div>
      </div>
    </div>
  );
}
