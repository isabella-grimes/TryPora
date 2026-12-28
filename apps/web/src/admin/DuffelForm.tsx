/** Settings for the two built-in Duffel adapters (flights, and hotels with Duffel Stays). */
import { useEffect, useState } from 'preact/hooks';
import { can, del, get, post, put, type User } from './api';
import { Back, Badge, ErrorBox, Field, HealthBadge, Num, Select, Text, Toggle, fmtDate, useAsync } from './ui';
import { NotSoldNotice } from './Selling';
import { SampleForm, TestResult, defaultSample, sampleToQuery } from './TestPanel';

export default function DuffelForm({ conn, user, onSaved }: { conn: any; user: User; onSaved: () => void }) {
  const hotels = conn.builtin === 'duffel_stays';
  const category = hotels ? 'hotels' : 'flights';
  const [cfg, setCfg] = useState<any>(JSON.parse(JSON.stringify(conn.definition)));
  const [dirty, setDirty] = useState(false);
  const [token, setToken] = useState('');
  const [sample, setSample] = useState(defaultSample());
  const [result, setResult] = useState<any>(null);
  const [secrets, setSecrets] = useState<any[]>(conn.secrets || []);
  const [selling, setSelling] = useState<any>(null);
  const [other, setOther] = useState<any>(null);
  const [both, setBoth] = useState(true);
  useEffect(() => {
    get('/selling').then((r) => {
      setSelling(r);
      const o = r.suppliers.find((s: any) => s.id === 'duffel')?.connectors.find((c: any) => c.category !== category);
      if (o) get('/connectors').then((all) => setOther(all.connectors.find((c: any) => c.id === o.id) ?? null)).catch(() => { /* optional */ });
    }).catch(() => { /* only for the notice and the shared token */ });
  }, []);
  const save = useAsync<void>();
  const test = useAsync<void>();
  const misc = useAsync<void>();
  const manager = can(user, 'manager');
  const set = (patch: any) => { setCfg({ ...cfg, ...patch }); setDirty(true); };
  const hint = secrets.find((s) => s.name === 'access_token');
  const body = (extra: object) => ({ connectorId: conn.id, kind: 'builtin', builtin: conn.builtin, definition: cfg, ...extra });

  return (
    <div class="editor">
      <header class="ph">
        <div>
          <Back href="#/suppliers">Direct selling</Back>
          <h1>{cfg.name} <Badge tone="info">built-in</Badge></h1>
          <div class="row wrap small"><HealthBadge status={conn.health.status} /><span class="muted">{conn.health.message}</span><span class="muted">version {conn.version}</span>{other && <a href={`#/connectors/${other.id}`}>Duffel {other.category}</a>}</div>
        </div>
        {manager && (
          <div class="row">
            <Toggle checked={conn.enabled} label={conn.enabled ? 'Enabled' : 'Disabled'} disabled={misc.busy || dirty || (!conn.enabled && !hint)} onChange={(v) => misc.run(async () => { await post(`/connectors/${conn.id}/enabled`, { enabled: v }); onSaved(); })} />
            <button class="b ghost sm" disabled={misc.busy || !hint} onClick={() => misc.run(async () => { await post(`/connectors/${conn.id}/health`); onSaved(); })}>Health check</button>
          </div>
        )}
      </header>
      <NotSoldNotice d={selling} enabled={!!conn.enabled} hosted={false} what={hotels ? 'Duffel hotels' : 'Duffel flights'} />
      <ErrorBox error={misc.error} />

      <div class="card info">
        <h2>{hotels ? 'How Duffel Stays works with GraceLink' : 'How Duffel works with GraceLink'}</h2>
        <ul>
          {hotels ? <>
            <li><strong>Duffel gives access to hotels on request.</strong> Ask for it at <a href="https://duffel.com/contact-us" target="_blank" rel="noopener noreferrer">duffel.com/contact-us</a> (option "Get access to Duffel Stays"). The health check tells you when it is missing.</li>
            <li>When enabled, Duffel hotels appear in hotel results with a <strong>Book now</strong> button. The room is paid from your Duffel balance when it is booked.</li>
            <li>With a token starting <code>duffel_test_</code>, every search shows Duffel's own test hotels, whatever city is searched, because no other hotels exist in test mode. Some test rooms are made to fail on purpose.</li>
            <li>For real rooms: a live token, and enough money in your Duffel balance.</li>
            <li>Hotels are found around the city centre. Each hotel shows its cheapest room that is paid in advance. Several rooms are searched only when each has the same number of adults and children.</li>
          </> : <>
            <li>When enabled, Duffel fares appear in flight results marked "Sold by GraceLink", with a <strong>Book now</strong> button. The ticket is paid from your Duffel balance when it is booked.</li>
            <li>A token starting <code>duffel_test_</code> books test flights only (Duffel Airways and test airlines; nothing is real). Use it until the whole flow works for you.</li>
            <li>For real tickets: a live token, and enough money in your Duffel balance to pay for the tickets you sell.</li>
          </>}
          <li>What happens after <strong>Book now</strong> (send the booking to your team, or pay by card) is set under <a href="#/selling">Selling &amp; pricing</a>.</li>
          <li>Selling prices (markup, fees and VAT) are set under <a href="#/selling/pricing">Pricing rules</a>, not here.</li>
        </ul>
      </div>

      <div class="card stack">
        <h2>Account</h2>
        <Field label="Access token (secret)" hint="Duffel dashboard → Developers → Access tokens. Stored encrypted; never shown again.">
          <div class="row">
            <span class="w140">{hint ? <span title={`updated ${fmtDate(hint.updated_at)}`}>{hint.hint}</span> : <span class="muted">not set</span>}</span>
            <input type="password" autocomplete="new-password" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} disabled={!manager} />
            {manager && <button class="b ghost sm" disabled={!token || misc.busy} onClick={() => misc.run(async () => { const value = token.trim(); const r = await put(`/connectors/${conn.id}/secrets/access_token`, { value }); setSecrets(r.secrets); if (both && other) await put(`/connectors/${other.id}/secrets/access_token`, { value }); setToken(''); })}>Save token</button>}
            {manager && hint && <button class="b ghost sm danger" onClick={() => confirm('Delete the stored access token? Duffel offers stop appearing until a new one is saved.') && misc.run(async () => { const r = await del(`/connectors/${conn.id}/secrets/access_token`); setSecrets(r.secrets); })}>Delete</button>}
          </div>
        </Field>
        {manager && other && <label class="check"><input type="checkbox" checked={both} onChange={(e) => setBoth((e.target as HTMLInputElement).checked)} /> <span>Save the token for Duffel {other.category} too</span></label>}
        {manager && !hint && other?.secrets?.length > 0 && <div class="row wrap"><button class="b primary sm" disabled={misc.busy} onClick={() => misc.run(async () => { const r = await put(`/connectors/${conn.id}/secrets/access_token`, { from: other.id }); setSecrets(r.secrets); })}>Use the token saved for Duffel {other.category}</button></div>}
        <div class="grid g3">
          <Field label="Display name"><Text value={cfg.name} onInput={(v) => set({ name: v })} /></Field>
          <Field label="Seller name in results" hint={hotels ? 'Shown to customers as who sells the room' : 'Shown to customers as who sells the ticket'}><Text value={cfg.sellerName} onInput={(v) => set({ sellerName: v })} /></Field>
          {hotels ? <>
            <Field label="Distance from the city centre, km" hint="A larger distance finds more hotels and is slower"><Num value={cfg.radiusKm} min={1} max={100} onInput={(v) => set({ radiusKm: v })} /></Field>
            <Field label="Hotels per search" hint="Cheapest first"><Num value={cfg.hotelLimit} min={1} max={200} onInput={(v) => set({ hotelLimit: v })} /></Field>
          </> : <>
          <Field label="Most stops"><Select value={String(cfg.maxConnections)} options={[['0', 'Direct only'], ['1', 'Up to 1 stop'], ['2', 'Up to 2 stops']]} onChange={(v) => set({ maxConnections: Number(v) })} /></Field>
          <Field label="Results per search"><Num value={cfg.offerLimit} min={1} max={200} onInput={(v) => set({ offerLimit: v })} /></Field>
          <Field label="Fallback child age" hint="Internal searches without ages only (2–11)"><Num value={cfg.childAge} min={2} max={11} onInput={(v) => set({ childAge: v })} /></Field>
          <Field label="Fallback infant age" hint="Internal searches without ages only (0 or 1)"><Num value={cfg.infantAge} min={0} max={1} onInput={(v) => set({ infantAge: v })} /></Field>
          </>}
        </div>
        <h2>Limits</h2>
        <div class="grid g4">
          {!hotels && <Field label="Duffel search time, ms" hint="Duffel answers with the offers it has by then"><Num value={cfg.supplierTimeoutMs} min={2000} max={60000} onInput={(v) => set({ supplierTimeoutMs: v })} /></Field>}
          <Field label="Timeout ms" hint={hotels ? 'How long a hotel search may take' : 'Must be higher than the search time'}><Num value={cfg.timeoutMs} min={3000} max={30000} onInput={(v) => set({ timeoutMs: v })} /></Field>
          <Field label="Cache seconds" hint="Prices are checked again at booking either way"><Num value={cfg.cacheSeconds} min={0} max={1200} onInput={(v) => set({ cacheSeconds: v })} /></Field>
          <Field label="Priority"><Num value={cfg.priority} min={0} max={100} onInput={(v) => set({ priority: v })} /></Field>
          <Field label="Rate limit (requests / seconds)"><div class="row"><Num value={cfg.rateLimit.requests} min={1} onInput={(v) => set({ rateLimit: { ...cfg.rateLimit, requests: v } })} /><span>/</span><Num value={cfg.rateLimit.perSeconds} min={1} onInput={(v) => set({ rateLimit: { ...cfg.rateLimit, perSeconds: v } })} /></div></Field>
        </div>
        {manager && (
          <div class="savebar inline">
            <ErrorBox error={save.error} />
            <div class="row">
              <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : `Saved, version ${conn.version}`}</span>
              <button class="b primary" disabled={!dirty || save.busy} onClick={() => save.run(async () => { await put(`/connectors/${conn.id}`, { definition: cfg, baseVersion: conn.version }); setDirty(false); onSaved(); })}>Save</button>
            </div>
          </div>
        )}
      </div>

      <div class="card stack">
        <h2>Test request</h2>
        <p class="muted small">Searches Duffel with the saved token and the settings above (saved or not). Nothing is booked.</p>
        <SampleForm value={sample} onChange={setSample} category={category} />
        <div class="row">
          <button class="b primary" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ query: sampleToQuery(sample, category) }))))}>{test.busy ? 'Requesting…' : 'Test request'}</button>
          <button class="b ghost" disabled={test.busy || !manager || !hint} onClick={() => test.run(async () => setResult(await post('/connectors/test', body({ mode: 'health' }))))}>Test health check</button>
          {!hint && <span class="muted small">Save an access token first.</span>}
        </div>
        <ErrorBox error={test.error} />
        <TestResult result={result} category={category} />
      </div>
    </div>
  );
}
