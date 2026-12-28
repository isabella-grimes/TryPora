/**
 * Selling & pricing (online booking switch, pricing rules, company and VAT, invoices, checkout),
 * and two of the API connections: Payments (Stripe) and Direct selling (the booking suppliers).
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { priceOffer } from '@gracelink/core/pricing';
import type { MarkupRule, SellSetup } from '@gracelink/core/booking';
import { can, del, get, post, put, type User } from './api';
import { Area, Badge, ErrorBox, Field, Num, Select, Text, Toggle, useAsync } from './ui';
import ConnectionTable from './ConnectionTable';
import { PAYMENT_PROVIDERS } from './payment-list';
import { money } from './sales-ui';

type Tab = 'booking' | 'pricing' | 'company' | 'invoices';
const CABINS = ['economy', 'premium', 'business', 'first'] as const;
const list = (s: string, re: RegExp) => s.toUpperCase().split(/[\s,]+/).map((x) => x.trim()).filter((x) => re.test(x));

function Codes({ value, onChange, re, placeholder }: { value: string[]; onChange: (v: string[]) => void; re: RegExp; placeholder: string }) {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => { setText(value.join(', ')); }, [value.join(',')]);
  return <input class="mono" value={text} placeholder={placeholder} onInput={(e) => setText((e.target as HTMLInputElement).value)} onBlur={() => onChange(list(text, re))} />;
}

function MarkupFields({ r, set, cur }: { r: Pick<MarkupRule, 'percent' | 'fixed' | 'perPassenger' | 'minMarkup' | 'maxMarkup'>; set: (k: string, v: number) => void; cur: string }) {
  return (
    <div class="grid g4">
      <Field label="Percent of fare" hint="0–50"><Num value={r.percent} min={0} max={50} step={0.1} onInput={(v) => set('percent', v)} /></Field>
      <Field label={`Fixed per booking (${cur})`}><Num value={r.fixed} min={0} step={0.5} onInput={(v) => set('fixed', v)} /></Field>
      <Field label={`Per passenger or room (${cur})`}><Num value={r.perPassenger} min={0} step={0.5} onInput={(v) => set('perPassenger', v)} /></Field>
      <Field label={`Minimum markup (${cur})`} hint="0 = none"><Num value={r.minMarkup} min={0} step={1} onInput={(v) => set('minMarkup', v)} /></Field>
      <Field label={`Maximum markup (${cur})`} hint="0 = no cap"><Num value={r.maxMarkup} min={0} step={1} onInput={(v) => set('maxMarkup', v)} /></Field>
    </div>
  );
}

function Preview({ s }: { s: SellSetup }) {
  const [p, setP] = useState({ fare: '400', currency: 'GBP', passengers: 1, airline: '', origin: 'LHR', destination: 'DXB', cabin: 'economy', supplier: 'duffel' });
  const r = useMemo(() => {
    const minor = Math.round(Number(p.fare) * 100);
    if (!Number.isFinite(minor) || minor <= 0) return null;
    try { return priceOffer(s, minor, p.currency, { supplier: p.supplier, airline: p.airline || undefined, origin: p.origin || undefined, destination: p.destination || undefined, cabin: p.cabin, passengers: p.passengers }); } catch { return null; }
  }, [s, p]);
  const rule = r?.rule_id ? s.markupRules.find((x) => x.id === r.rule_id) : null;
  return (
    <div class="card preview">
      <h2>Price check</h2>
      <p class="muted small">Try a supplier price to see what the traveller pays with the rules above (unsaved changes included).</p>
      <div class="grid g4">
        <Field label="Supplier price (whole booking)"><input inputMode="decimal" value={p.fare} onInput={(e) => setP({ ...p, fare: (e.target as HTMLInputElement).value })} /></Field>
        <Field label="Currency"><Select value={p.currency} onChange={(v) => setP({ ...p, currency: v })} options={['GBP', 'USD', 'EUR', 'SAR']} /></Field>
        <Field label="Supplier"><Select value={p.supplier} onChange={(v) => setP({ ...p, supplier: v })} options={[['duffel', 'Duffel flights'], ['duffel_stays', 'Duffel Stays (hotels)'], ['liteapi_flights', 'LiteAPI flights'], ['liteapi_hotels', 'LiteAPI hotels']]} /></Field>
        <Field label="Passengers (or rooms)"><Num value={p.passengers} min={1} max={9} onInput={(v) => setP({ ...p, passengers: Math.max(1, Math.min(9, v || 1)) })} /></Field>
        <Field label="Cabin"><Select value={p.cabin} onChange={(v) => setP({ ...p, cabin: v })} options={[...CABINS]} /></Field>
        <Field label="Airline (2 letters)"><input class="mono" maxLength={2} value={p.airline} onInput={(e) => setP({ ...p, airline: (e.target as HTMLInputElement).value.toUpperCase() })} /></Field>
        <Field label="From"><input class="mono" maxLength={3} value={p.origin} onInput={(e) => setP({ ...p, origin: (e.target as HTMLInputElement).value.toUpperCase() })} /></Field>
        <Field label="To"><input class="mono" maxLength={3} value={p.destination} onInput={(e) => setP({ ...p, destination: (e.target as HTMLInputElement).value.toUpperCase() })} /></Field>
      </div>
      {r && (
        <div class="price-out">
          <div><span>Supplier</span><strong>{money(r.supplier_minor, r.currency)}</strong></div>
          <div class="op">+</div>
          <div><span>Markup</span><strong>{money(r.markup_minor, r.currency)}</strong></div>
          <div class="op">=</div>
          <div class="total"><span>Traveller pays</span><strong>{money(r.sell_minor, r.currency)}</strong></div>
          <div class="note">{rule ? <>Rule: <strong>{rule.label || rule.id}</strong></> : 'Default markup (no rule matched)'}{r.vat_minor ? <>, VAT inside margin {money(r.vat_minor, r.currency)}</> : null}</div>
        </div>
      )}
    </div>
  );
}

export function Selling({ tab, user }: { tab?: string; user: User }) {
  const [d, setD] = useState<any>(null);
  const [s, setS] = useState<SellSetup | null>(null);
  const [saved, setSaved] = useState('');
  const a = useAsync<void>();
  const load = () => a.run(async () => { const r = await get('/selling'); setD(r); setS(r.setup); });
  useEffect(() => { load(); }, []);
  const t: Tab = (['booking', 'pricing', 'company', 'invoices'] as Tab[]).includes(tab as Tab) ? (tab as Tab) : 'booking';
  if (!s || !d) return <div><h1>Selling &amp; pricing</h1><ErrorBox error={a.error} /></div>;
  const manager = can(user, 'manager');
  const dirty = JSON.stringify(s) !== JSON.stringify(d.setup);
  const set = <K extends keyof SellSetup>(k: K, v: SellSetup[K]) => { setS({ ...s, [k]: v }); setSaved(''); };
  const save = (next = s) => a.run(async () => { const r = await put('/selling', next); setD({ ...d, setup: r.setup }); setS(r.setup); setSaved('Saved.'); });
  const supplierReady = d.suppliers.some((x: any) => x.connectors.some((c: any) => c.enabled));
  const request = s.checkout.mode === 'request';
  const checks = [
    request ? { ok: d.whatsapp, label: 'WhatsApp number that receives the bookings', href: '#/content/contacts', fix: 'Add it (Contacts)' } : { ok: d.stripe.ready || d.supplierPay, label: d.stripe.ready || !d.supplierPay ? 'Card payments set up' : 'Card payments set up (customers pay the supplier)', href: '#/payments', fix: 'Add your Stripe keys, or let customers pay the supplier (Direct selling → LiteAPI or Viator)' },
    { ok: supplierReady, label: 'A booking supplier is connected and enabled', href: '#/suppliers', fix: 'Connect Duffel, LiteAPI or Viator' },
    { ok: !!s.company.address.trim(), label: 'Company address for invoices', href: '#/selling/company', fix: 'Add it' },
    { ok: s.vat.treatment === 'none' || !!s.company.vatNumber.trim(), label: 'VAT number (needed when VAT applies)', href: '#/selling/company', fix: 'Add it' },
  ];
  const cur = s.baseCurrency;
  const rules = s.markupRules;
  const setRule = (i: number, r: MarkupRule) => set('markupRules', rules.map((x, j) => (j === i ? r : x)));
  const move = (i: number, dir: -1 | 1) => { const n = [...rules]; const [x] = n.splice(i, 1); n.splice(i + dir, 0, x); set('markupRules', n); };
  return (
    <div>
      <header class="ph">
        <div><h1>Selling &amp; pricing</h1><p class="muted">Sell flights, hotels and tours directly on gracelinktravel.com: {request ? 'travellers send their booking to your team, who take the payment and book with the supplier.' : 'travellers pay GraceLink by card, and GraceLink books and pays the supplier.'} Where the supplier takes the card (LiteAPI if you choose so, Viator always), you earn a commission instead.</p></div>
        <div class="row">{s.enabled ? <Badge tone="ok">Online booking on</Badge> : <Badge>Online booking off</Badge>}{d.stripe.mode === 'test' && <Badge tone="warn">Stripe test mode</Badge>}</div>
      </header>
      <nav class="tabs-a">
        <a class={t === 'booking' ? 'on' : ''} href="#/selling">Online booking</a>
        <a class={t === 'pricing' ? 'on' : ''} href="#/selling/pricing">Pricing rules</a>
        <a class={t === 'company' ? 'on' : ''} href="#/selling/company">Company &amp; VAT</a>
        <a class={t === 'invoices' ? 'on' : ''} href="#/selling/invoices">Invoices &amp; checkout</a>
      </nav>
      <ErrorBox error={a.error} />

      {t === 'booking' && (
        <div class="stack">
          <div class="card hero-switch">
            <div class="grow">
              <h2>Online booking</h2>
              <p class="muted">When on, flights and hotels from your booking suppliers show a <strong>Book now</strong> button. {request ? 'Travellers enter their details, and the booking is saved for your team.' : 'Travellers enter their details, pay by card and get their e-ticket or hotel confirmation from GraceLink.'} Affiliate partners keep their own <strong>Book on …</strong> buttons. When off, travellers see the same flights and hotels with a WhatsApp button and your team books them.</p>
            </div>
            <Toggle checked={s.enabled} disabled={!manager || a.busy} onChange={(v) => { const next = { ...s, enabled: v }; setS(next); save(next); }} label={s.enabled ? 'On' : 'Off'} />
          </div>
          <div class="card">
            <h2>After "Book now"</h2>
            <div class="stack">
              {([
                ['request', 'Send booking on WhatsApp (no payment yet)', 'The booking is saved with the travellers\' details and passport pictures. The customer presses "Send booking", and WhatsApp opens with the booking reference for your team. You agree the payment, then complete the booking under Bookings. Works with suppliers in test and live mode.'],
                ['pay', 'Pay by card on the site', 'The customer pays at once, and the ticket or room is booked automatically. Needs Stripe, or a supplier that takes the card. For when you go live with card payments.'],
              ] as const).map(([v, label, text]) => (
                <label class="choice"><input type="radio" name="checkout-mode" checked={s.checkout.mode === v} disabled={!manager || a.busy} onChange={() => { const next = { ...s, checkout: { ...s.checkout, mode: v } }; setS(next); save(next); }} /> <span><strong>{label}</strong><span class="muted small">{text}</span></span></label>
              ))}
              <p class="muted small" style="margin:0">Tours from Viator always use Viator's own card form.</p>
            </div>
          </div>
          <div class="card">
            <h2>Checklist</h2>
            <ul class="checklist">
              {checks.map((c) => <li class={c.ok ? 'ok' : 'todo'}><span class="tick" aria-hidden="true">{c.ok ? '✓' : '!'}</span><span class="grow">{c.label}</span>{!c.ok && <a href={c.href}>{c.fix}</a>}</li>)}
            </ul>
          </div>
          <div class="card">
            <h2>Rounding</h2>
            <Toggle checked={s.roundUp} disabled={!manager} onChange={(v) => set('roundUp', v)} label="Round selling prices up to whole units (e.g. £412.37 → £413)" />
          </div>
        </div>
      )}

      {t === 'pricing' && (
        <div class="stack">
          <div class="card">
            <h2>Default markup</h2>
            <p class="muted small">Used when no rule below matches. Amounts are in the fare's currency.</p>
            <MarkupFields r={s.defaultMarkup} cur={cur} set={(k, v) => set('defaultMarkup', { ...s.defaultMarkup, [k]: v })} />
          </div>
          <div class="card">
            <div class="row between"><h2>Rules</h2>{manager && <button class="b sm" onClick={() => set('markupRules', [...rules, { id: `rule-${Date.now().toString(36)}`, active: true, label: '', suppliers: [], airlines: [], origins: [], destinations: [], cabins: [], percent: 0, fixed: 0, perPassenger: 0, minMarkup: 0, maxMarkup: 0 }])}>Add rule</button>}</div>
            <p class="muted small">The first active rule that matches a fare sets its markup. Empty lists match anything. A rule with airlines, cabins or "From" never matches a hotel; use the supplier <code>LITEAPI_HOTELS</code> for hotel rules. Hotels are never sold below the supplier's suggested price when that is switched on.</p>
            {rules.length === 0 && <p class="muted">No rules yet: every fare uses the default markup.</p>}
            <div class="stack">
              {rules.map((r, i) => {
                const upd = (k: keyof MarkupRule, v: unknown) => setRule(i, { ...r, [k]: v } as MarkupRule);
                return (
                  <fieldset class={'rule' + (r.active ? '' : ' off')}>
                    <legend>#{i + 1} {r.label || r.id}</legend>
                    <div class="row wrap between">
                      <Toggle checked={r.active} onChange={(v) => upd('active', v)} label="Active" />
                      <div class="row">
                        <button class="b ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                        <button class="b ghost sm" disabled={i === rules.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                        <button class="b ghost sm danger" onClick={() => set('markupRules', rules.filter((_, j) => j !== i))}>Remove</button>
                      </div>
                    </div>
                    <div class="grid g3">
                      <Field label="Name"><Text value={r.label} onInput={(v) => upd('label', v)} placeholder="e.g. Gulf routes, business class" /></Field>
                      <Field label="Airlines" hint="2-letter codes, comma separated"><Codes value={r.airlines} onChange={(v) => upd('airlines', v)} re={/^[A-Z0-9]{2}$/} placeholder="EK, QR, BA" /></Field>
                      <Field label="Cabins"><div class="row wrap">{CABINS.map((c) => <label class="chk"><input type="checkbox" checked={r.cabins.includes(c)} onChange={(e) => upd('cabins', (e.target as HTMLInputElement).checked ? [...r.cabins, c] : r.cabins.filter((x) => x !== c))} /> {c}</label>)}</div></Field>
                      <Field label="From (airport or city codes)"><Codes value={r.origins} onChange={(v) => upd('origins', v)} re={/^[A-Z]{3}$/} placeholder="LHR, LGW, MAN" /></Field>
                      <Field label="To (airport or city codes)"><Codes value={r.destinations} onChange={(v) => upd('destinations', v)} re={/^[A-Z]{3}$/} placeholder="DXB, JED, RUH" /></Field>
                      <Field label="Suppliers"><Codes value={r.suppliers.map((x) => x.toUpperCase())} onChange={(v) => upd('suppliers', v.map((x) => x.toLowerCase()))} re={/^[A-Z0-9_-]{2,40}$/} placeholder="any" /></Field>
                    </div>
                    <MarkupFields r={r} cur="fare currency" set={(k, v) => upd(k as keyof MarkupRule, v)} />
                  </fieldset>
                );
              })}
            </div>
          </div>
          <Preview s={s} />
        </div>
      )}

      {t === 'company' && (
        <div class="stack">
          <div class="card">
            <h2>Company on invoices</h2>
            <div class="grid g2">
              <Field label="Legal name"><Text value={s.company.legalName} onInput={(v) => set('company', { ...s.company, legalName: v })} /></Field>
              <Field label="Trading name"><Text value={s.company.tradingName} onInput={(v) => set('company', { ...s.company, tradingName: v })} /></Field>
              <Field label="Registered address" wide><Area mono={false} rows={3} value={s.company.address} onInput={(v) => set('company', { ...s.company, address: v })} /></Field>
              <Field label="Country (2 letters)"><Text mono value={s.company.country} onInput={(v) => set('company', { ...s.company, country: v.toUpperCase().slice(0, 2) })} /></Field>
              <Field label="Company number" hint="Companies House"><Text mono value={s.company.companyNumber} onInput={(v) => set('company', { ...s.company, companyNumber: v })} /></Field>
              <Field label="VAT registration number"><Text mono value={s.company.vatNumber} onInput={(v) => set('company', { ...s.company, vatNumber: v })} placeholder="GB123456789" /></Field>
              <Field label="Licences" hint="ATOL, ABTA or IATA numbers, printed on invoices"><Text value={s.company.licences} onInput={(v) => set('company', { ...s.company, licences: v })} /></Field>
              <Field label="Email"><Text type="email" value={s.company.email} onInput={(v) => set('company', { ...s.company, email: v })} /></Field>
              <Field label="Phone"><Text value={s.company.phone} onInput={(v) => set('company', { ...s.company, phone: v })} /></Field>
              <Field label="Website"><Text value={s.company.website} onInput={(v) => set('company', { ...s.company, website: v })} /></Field>
            </div>
          </div>
          <div class="card">
            <h2>VAT</h2>
            <p class="muted small">Your accountant decides which treatment applies. Nothing here is tax advice.</p>
            <div class="grid g2">
              <Field label="Treatment"><Select value={s.vat.treatment} onChange={(v) => set('vat', { ...s.vat, treatment: v })} options={[['none', 'No VAT on margin'], ['margin_inclusive', 'VAT included in the margin (e.g. TOMS)']]} /></Field>
              <Field label="Rate (%)"><Num value={s.vat.rate} min={0} max={30} step={0.5} onInput={(v) => set('vat', { ...s.vat, rate: v })} /></Field>
              <Field label="Note printed on invoices" wide><Text value={s.vat.note} onInput={(v) => set('vat', { ...s.vat, note: v })} placeholder="e.g. Tour Operators' Margin Scheme" /></Field>
            </div>
            <Toggle checked={s.vat.showOnInvoice} onChange={(v) => set('vat', { ...s.vat, showOnInvoice: v })} label="Show VAT as a separate amount on invoices" />
          </div>
          <div class="card">
            <h2>Books</h2>
            <Field label="Base currency" hint="Reports also show each transaction currency"><Select value={s.baseCurrency} onChange={(v) => set('baseCurrency', v)} options={['GBP', 'USD', 'EUR', 'SAR']} /></Field>
          </div>
        </div>
      )}

      {t === 'invoices' && (
        <div class="stack">
          <div class="card">
            <h2>Invoice numbering and text</h2>
            <div class="grid g2">
              <Field label="Invoice prefix" hint={`Next looks like ${s.invoices.prefix}-${new Date().getFullYear()}-000001`}><Text mono value={s.invoices.prefix} onInput={(v) => set('invoices', { ...s.invoices, prefix: v.toUpperCase() })} /></Field>
              <Field label="Credit note prefix"><Text mono value={s.invoices.creditPrefix} onInput={(v) => set('invoices', { ...s.invoices, creditPrefix: v.toUpperCase() })} /></Field>
              <Field label="Footer" wide><Area mono={false} rows={2} value={s.invoices.footer} onInput={(v) => set('invoices', { ...s.invoices, footer: v })} /></Field>
              <Field label="Terms printed on invoices" wide><Area mono={false} rows={4} value={s.invoices.terms} onInput={(v) => set('invoices', { ...s.invoices, terms: v })} /></Field>
            </div>
          </div>
          <div class="card">
            <h2>Checkout</h2>
            <div class="grid g2">
              <Field label="Terms and conditions link"><Text value={s.checkout.termsUrl} onInput={(v) => set('checkout', { ...s.checkout, termsUrl: v })} /></Field>
              <Field label="Erase passport numbers after (days)" hint="Counted from the last flight"><Num value={s.checkout.passportRetentionDays} min={1} max={3650} onInput={(v) => set('checkout', { ...s.checkout, passportRetentionDays: Math.round(v) })} /></Field>
              <Field label="Currencies customers can pay in" hint="A fare in any other currency is shown but not bookable"><Codes value={s.checkout.chargeCurrencies} onChange={(v) => set('checkout', { ...s.checkout, chargeCurrencies: v })} re={/^[A-Z]{3}$/} placeholder="GBP, USD, EUR" /></Field>
            </div>
          </div>
        </div>
      )}

      {manager && t !== 'booking' && (
        <div class={dirty || saved ? 'savebar' : 'savebar idle'}><div class="row">
          {saved && !dirty ? <span class="okmsg">{saved}</span> : <span class={dirty ? 'dirty' : 'muted'}>{dirty ? 'Unsaved changes' : 'No changes'}</span>}
          <button class="b ghost" disabled={!dirty || a.busy} onClick={() => { setS(d.setup); setSaved(''); }}>Discard</button>
          <button class="b primary" disabled={!dirty || a.busy} onClick={() => save()}>Save</button>
        </div></div>
      )}
      {manager && t === 'booking' && dirty && (
        <div class="savebar"><div class="row"><span class="dirty">Unsaved changes</span><button class="b ghost" disabled={a.busy} onClick={() => setS(d.setup)}>Discard</button><button class="b primary" disabled={a.busy} onClick={() => save()}>Save</button></div></div>
      )}
    </div>
  );
}

// ---------------- payments ----------------

export function Payments({ user }: { user: User }) {
  const [d, setD] = useState<any>(null);
  const [keys, setKeys] = useState({ secretKey: '', webhookSecret: '' });
  const [test, setTest] = useState<any>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setD(await get('/payments'))); }, []);
  const admin = can(user, 'super_admin');
  if (!d) return <div><h1>Payments</h1><ErrorBox error={a.error} /></div>;
  const st = d.stripe;
  const copy = (s: string) => navigator.clipboard?.writeText(s);
  return (
    <div>
      <header class="ph">
        <div><h1>Payments</h1><p class="muted">How customers pay for what you sell yourself. Card details go straight to the payment company and never reach GraceLink's servers.</p></div>
      </header>
      <ErrorBox error={a.error} />
      <div class="row wrap pay-head"><h2>Stripe</h2>
        <div class="row">{st.ready ? <Badge tone="ok">Ready</Badge> : <Badge tone="warn">Not set up</Badge>}{st.mode && <Badge tone={st.mode === 'live' ? 'ok' : 'warn'}>{st.mode === 'live' ? 'Live' : 'Test mode'}</Badge>}</div>
        <span class="muted">Cards, for Grace Link Travel &amp; Tourism Company Ltd.</span>
      </div>
      <div class="stack">
      <div class="grid g2">
        <div class="card">
          <h3>1. Secret key</h3>
          <p class="muted small">Use a limited key, which starts with <span class="mono">rk_</span>. If it ever leaks, it can do far less harm than a full-access <span class="mono">sk_</span> key.</p>
          <ol class="small" style="padding-inline-start:1.2rem">
            <li>In Stripe, open <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener">API keys</a>. Start in a sandbox or test mode until you are ready for real payments.</li>
            <li>Create a secret key with custom permissions, and give it only these:
              <ul style="padding-inline-start:1.2rem">{(d.permissions as string[]).map((p) => <li><strong>{p}</strong></li>)}</ul></li>
            <li>Paste the key here, save, then press <strong>Test Stripe</strong> below. It tells you if a permission is missing.</li>
          </ol>
          {st.fullAccess && <div class="warn-box" style="margin-bottom:.6rem">The saved key has full access to your Stripe account. It works, but a limited key is safer: create one, save it here, then delete the old key in Stripe.</div>}
          {st.secretKey ? <p>Saved: <span class="mono">{st.secretKey}</span></p> : <p class="muted">Not set</p>}
          {admin && (
            <div class="row">
              <input class="grow mono" type="password" autocomplete="off" aria-label="Stripe secret key" placeholder={st.secretKey ? 'Replace key' : 'rk_test_… or rk_live_…'} value={keys.secretKey} onInput={(e) => setKeys({ ...keys, secretKey: (e.target as HTMLInputElement).value })} />
              <button class="b primary" disabled={!keys.secretKey || a.busy} onClick={() => a.run(async () => { const r = await put('/payments/stripe', { secretKey: keys.secretKey }); setD({ ...d, stripe: r.stripe }); setKeys({ ...keys, secretKey: '' }); })}>Save</button>
              {st.secretKey && <button class="b ghost danger" disabled={a.busy} onClick={() => confirm('Remove the Stripe secret key? Online booking stops taking payments.') && a.run(async () => { const r = await del('/payments/stripe/secretKey'); setD({ ...d, stripe: r.stripe }); })}>Remove</button>}
            </div>
          )}
        </div>
        <div class="card">
          <h3>2. Webhook</h3>
          <p class="muted small">Stripe Dashboard → Developers → Webhooks → Add endpoint. Paste this URL and select these events, then copy the signing secret here.</p>
          <div class="row"><code class="grow copyable">{d.webhookUrl}</code><button class="b ghost sm" onClick={() => copy(d.webhookUrl)}>Copy</button></div>
          <ul class="mono small" style="padding-inline-start:1.2rem;overflow-wrap:anywhere">{(d.events as string[]).map((e) => <li>{e}</li>)}</ul>
          {st.webhookSecret ? <p>Signing secret saved: <span class="mono">{st.webhookSecret}</span></p> : <p class="muted">Signing secret not set</p>}
          {admin && (
            <div class="row">
              <input class="grow mono" type="password" autocomplete="off" aria-label="Webhook signing secret" placeholder="whsec_…" value={keys.webhookSecret} onInput={(e) => setKeys({ ...keys, webhookSecret: (e.target as HTMLInputElement).value })} />
              <button class="b primary" disabled={!keys.webhookSecret || a.busy} onClick={() => a.run(async () => { const r = await put('/payments/stripe', { webhookSecret: keys.webhookSecret }); setD({ ...d, stripe: r.stripe }); setKeys({ ...keys, webhookSecret: '' }); })}>Save</button>
              {st.webhookSecret && <button class="b ghost danger" disabled={a.busy} onClick={() => confirm('Remove the webhook signing secret?') && a.run(async () => { const r = await del('/payments/stripe/webhookSecret'); setD({ ...d, stripe: r.stripe }); })}>Remove</button>}
            </div>
          )}
        </div>
      </div>
      <div class="card">
        <h3>3. Test the connection</h3>
        <div class="row">
          <button class="b" disabled={!st.secretKey || a.busy || !can(user, 'manager')} onClick={() => a.run(async () => setTest(await post('/payments/stripe/test')))}>Test Stripe</button>
          {test && (test.ok ? <span class="okmsg">Connected ({test.livemode ? 'live' : 'test'} mode){test.currencies.length ? `, balance in ${test.currencies.join(', ')}` : ''}.</span> : <span class="err inline">{test.error}</span>)}
        </div>
        {!admin && <p class="muted small">Only a super admin can change payment keys.</p>}
      </div>
      </div>
      <h2 class="pay-head">More ways to pay</h2>
      <p class="muted small">Not built yet. Open the account first: once you have its test keys, the connection is built and tested with your bookings, refunds and invoices.</p>
      <div class="option-grid">
        {PAYMENT_PROVIDERS.map((p) => (
          <div class="card option">
            <div class="row between"><strong>{p.name}</strong><Badge tone="warn">Account needed</Badge></div>
            <p class="small">{p.about}</p>
            <p class="small"><strong>You need:</strong> {p.access}</p>
            <div class="row wrap small">{p.links.map(([label, url]) => <a href={url} target="_blank" rel="noopener noreferrer">{label} ↗</a>)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- suppliers ----------------

/** Says why a connected supplier's offers do not reach travellers. `hosted`: the supplier takes the customer's card. */
export function NotSoldNotice({ d, enabled, hosted, what }: { d: any; enabled: boolean; hosted: boolean; what: string }) {
  if (!d || !enabled) return null;
  const m = d.setup.defaultMarkup;
  const noMarkup = !hosted && !d.setup.markupRules.some((r: any) => r.active) && !m.percent && !m.fixed && !m.perPassenger && !m.minMarkup;
  const markup = noMarkup && <p style="margin:.5rem 0 0"><strong>No markup is set, so customers see your cost price.</strong> <a href="#/selling/pricing">Set your markup</a></p>;
  const box = (body: ComponentChildren) => <div class="warn-box" role="status" style="margin-bottom:.8rem">{body}</div>;
  // bookings go to the team: only a WhatsApp number is needed
  if (d.setup.enabled && d.setup.checkout.mode === 'request') {
    if (d.whatsapp) return noMarkup ? box(markup) : null;
    return box(<><strong>Customers cannot see {what} yet.</strong> There is no WhatsApp number to send bookings to. <a href="#/content/contacts">Add one under Contact details</a>.</>);
  }
  const noCard = !d.stripe.ready && !hosted;
  if (d.setup.enabled && !noCard) return null;
  return (
    <div class="warn-box" role="status" style="margin-bottom:.8rem">
      {d.whatsapp
        ? <><strong>Customers see {what} with a WhatsApp button, not Book now.</strong> They send their choice to your team, and each request is listed under <a href="#/own/requests">GraceLink fares</a>. With a test or sandbox key nothing is shown, because those prices are not real.</>
        : <><strong>Customers cannot see {what} yet.</strong> There is no WhatsApp number to send requests to. <a href="#/content/contacts">Add one under Contact details</a>.</>}
      {d.whatsapp && markup}
      <p style="margin:.5rem 0 0">To show <strong>Book now</strong> and take cards on the site:</p>
      <ul style="margin:.2rem 0 0">
        {noCard && <li>set up a way to take the customer's card. {what.startsWith('LiteAPI') ? <>On the LiteAPI page, set <em>Who takes the customer's card</em> to <em>The customer pays LiteAPI</em> and add the Payment SDK key, or <a href="#/payments">add your Stripe keys</a>.</> : <a href="#/payments">Add your Stripe keys</a>}</li>}
        {!d.setup.enabled && <li>switch online booking on. <a href="#/selling">Open Selling &amp; pricing</a></li>}
      </ul>
    </div>
  );
}

export function Suppliers({ user }: { user: User }) {
  const [d, setD] = useState<any>(null);
  const [list, setList] = useState<any[]>([]);
  const a = useAsync<void>();
  const load = async () => {
    const [selling, all] = await Promise.all([get('/selling'), get('/connectors')]);
    setD(selling); setList(all.connectors.filter((c: any) => c.kind === 'builtin'));
  };
  useEffect(() => { a.run(load); }, []);
  const groups: [string, string, any[]][] = [
    ['Suppliers you can connect', '', (d?.suppliers ?? []).filter((s: any) => s.status === 'built_in')],
    ['Contract needed first', 'These suppliers give access only after an agreement. The connection is built once you have their contract, documentation and test keys.', (d?.suppliers ?? []).filter((s: any) => s.status !== 'built_in')],
  ];
  return (
    <div class="partners">
      <header class="ph"><div><h1>Direct selling</h1><p class="muted">Suppliers whose flights, hotels and tours you sell yourself: customers book on your site. Every supplier that is switched on is searched at the same time, together with your <a href="#/partners">partners</a>. A slow one does not hold up the others.</p></div></header>
      <ErrorBox error={a.error} />
      {!d && !a.error && <p class="muted">Loading…</p>}
      {d && !d.setup.enabled && <NotSoldNotice d={d} hosted={d.supplierPay} enabled={list.some((c) => c.enabled)} what="your suppliers' flights and hotels" />}
      {d && <ConnectionTable list={list} user={user} a={a} reload={load} />}
      {groups.map(([title, intro, items]) => items.length > 0 && (
        <section>
          <h2>{title}</h2>
          {intro && <p class="muted small">{intro}</p>}
          <div class="option-grid">
            {items.map((s: any) => (
              <article class="card option">
                <div class="row between"><strong>{s.name}</strong>{s.status !== 'built_in' && <Badge tone="warn">Contract needed</Badge>}</div>
                <div class="muted small">{s.products}</div>
                <p class="small">{s.summary}</p>
                <p class="small"><strong>What you need</strong></p>
                <ul class="small">{(s.needs as string[]).map((n) => <li>{n}</li>)}</ul>
                <div class="row wrap foot">
                  {s.connectors.map((c: any) => <a class="b primary sm" href={`#/connectors/${c.id}`}>{s.connectors.length > 1 ? (c.category === 'hotels' ? 'Set up hotels' : 'Set up flights') : 'Set up'}</a>)}
                  <a class="b ghost sm" href={s.docs} target="_blank" rel="noopener noreferrer">Documentation ↗</a>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
      {d && <p class="muted">Visa checks through Tamreer are set up under <a href="#/visa">Visa &amp; services</a>.</p>}
    </div>
  );
}
