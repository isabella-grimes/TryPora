/** Direct selling in the admin panel: sales overview, invoices and credit notes, accounting (reports, journal, chart of accounts). Bookings: Bookings.tsx. */
import { useEffect, useState } from 'preact/hooks';
import { BASE, can, get, post, put, type User } from './api';
import { DailyBars } from './DailyBars';
import { useMode, type Mode } from './mode';
import { daysAgo, Downloads, fillDays, ModeSwitch, money, MoneyAlerts, Range, STATUS, TestNote, today } from './sales-ui';
import { Badge, ButtonsTh, ErrorBox, Field, pct, Select, Text, useAsync } from './ui';

// ---------------- sales overview ----------------

export function SalesOverview() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  const [mode, setMode, modes] = useMode();
  useEffect(() => { if (mode) a.run(async () => setD(await get(`/sales/summary?from=${from}&to=${to}&mode=${mode}`))); }, [from, to, mode]);
  const totals: any[] = d?.totals ?? [];
  const currencies = totals.map((x) => x.currency);
  return (
    <div>
      <header class="ph">
        <div><h1>Sales</h1><p class="muted">Flights and hotels GraceLink sold itself (paid by card on the site, or to your team). Affiliate clicks and commission are under Revenue &amp; analytics.</p></div>
        <ModeSwitch mode={mode} set={setMode} n={modes} />
      </header>
      <TestNote mode={mode} />
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo}><Downloads path="/sales/summary" query={`from=${from}&to=${to}&mode=${mode}`} /></Range>
      <ErrorBox error={a.error} />
      <MoneyAlerts alerts={d?.alerts} />
      {d && (
        <>
          {totals.length === 0 && <div class="card empty"><strong>No confirmed sales in this period.</strong><p class="muted">Bookings appear here once the booking is confirmed. Switch online booking on under <a href="#/selling">Selling &amp; pricing</a>.</p></div>}
          {totals.map((t) => {
            const refund = (d.refunds as any[]).find((r) => r.currency === t.currency);
            return (
              <section class="kpi-group">
                <h2>{t.currency}</h2>
                <div class="kpis">
                  <div class="kpi"><span>Sales</span><strong>{money(t.sales, t.currency)}</strong><small>{t.bookings} bookings, {t.passengers} travellers</small></div>
                  <div class="kpi"><span>Gross margin</span><strong>{money(t.margin, t.currency)}</strong><small>{t.sales ? pct(t.margin / t.sales) : '—'} of sales</small></div>
                  <div class="kpi"><span>VAT in margin</span><strong>{money(t.vat, t.currency)}</strong><small>payable to HMRC</small></div>
                  <div class="kpi"><span>Card fees</span><strong>{t.fees == null ? '—' : money(t.fees, t.currency)}</strong><small>charged by Stripe</small></div>
                  <div class="kpi"><span>Refunds</span><strong>{money(refund?.amount ?? 0, t.currency)}</strong><small>{refund?.n ?? 0} refunds</small></div>
                  <div class="kpi"><span>Net margin</span><strong>{t.fees == null ? '—' : money(t.margin - t.vat - t.fees, t.currency)}</strong><small>margin − VAT − card fees</small></div>
                </div>
              </section>
            );
          })}
          <div class="kpis">
            <div class="kpi"><span>Checkouts started</span><strong>{d.checkouts}</strong><small>in this period</small></div>
            <div class="kpi"><span>Checkout conversion</span><strong>{d.conversion == null ? '—' : pct(d.conversion)}</strong><small>started and then confirmed</small></div>
            {(d.statuses as any[]).filter((s) => s.status === 'needs_attention' || s.status === 'failed').map((s) => (
              <a class="kpi link" href={`#/bookings?status=${s.status}`}><span>{STATUS[s.status].label}</span><strong>{s.n}</strong><small>show them</small></a>
            ))}
          </div>
          <div class="charts">
            {currencies.map((cur) => <DailyBars label={`Sales per day (${cur})`} format={(v) => money(v, cur).replace(/\.00$/, '')} empty="No sales in this period." rows={fillDays(d.range.from, d.range.to, (d.daily as any[]).filter((x) => x.currency === cur).map((x) => ({ day: x.day, value: x.sales })))} />)}
          </div>
          <div class="grid g2">
            <div class="card flush">
              <h2 class="pad">Top routes</h2>
              <table class="t max-md:as-cards"><thead><tr><th>Route</th><th class="n">Bookings</th><th class="n">Sales</th><th class="n">Margin</th></tr></thead>
                <tbody>{(d.routes as any[]).map((r) => <tr><td class="nowrap max-md:font-semibold">{r.route}</td><td class="n max-md:order-3 max-md:text-start" data-l="Bookings">{r.bookings}</td><td class="n max-md:font-semibold">{money(r.sales, r.currency)}</td><td class="n max-md:order-4" data-l="Margin">{money(r.margin, r.currency)}</td></tr>)}
                  {!d.routes.length && <tr><td colSpan={4} class="muted">No data</td></tr>}</tbody></table>
            </div>
            <div class="card flush">
              <h2 class="pad">Top hotels</h2>
              <table class="t max-md:as-cards"><thead><tr><th>Hotel</th><th class="n">Bookings</th><th class="n">Sales</th><th class="n">Margin</th></tr></thead>
                <tbody>{(d.hotels as any[]).map((r) => <tr><td class="max-md:font-semibold">{r.hotel}</td><td class="n max-md:order-3 max-md:text-start" data-l="Bookings">{r.bookings}</td><td class="n max-md:font-semibold">{money(r.sales, r.currency)}</td><td class="n max-md:order-4" data-l="Margin">{money(r.margin, r.currency)}</td></tr>)}
                  {!d.hotels.length && <tr><td colSpan={4} class="muted">No data</td></tr>}</tbody></table>
            </div>
            <div class="card flush">
              <h2 class="pad">Airlines and suppliers</h2>
              <table class="t"><thead><tr><th>Airline</th><th class="n">Bookings</th><th class="n">Sales</th></tr></thead>
                <tbody>{(d.airlines as any[]).map((r) => <tr><td>{r.airline}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td></tr>)}
                  {(d.suppliers as any[]).map((r) => <tr class="muted"><td>Supplier: {r.supplier}</td><td class="n">{r.bookings}</td><td class="n">{money(r.sales, r.currency)}</td></tr>)}
                  {!d.airlines.length && !d.suppliers.length && <tr><td colSpan={3} class="muted">No data</td></tr>}</tbody></table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------- invoices ----------------

export function Invoices() {
  const [from, setFrom] = useState(daysAgo(89));
  const [to, setTo] = useState(today());
  const [kind, setKind] = useState<'' | 'invoice' | 'credit_note'>('');
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  const [mode, setMode, modes] = useMode();
  useEffect(() => { if (mode) a.run(async () => setD(await get(`/invoices?from=${from}&to=${to}&mode=${mode}${kind ? `&kind=${kind}` : ''}`))); }, [from, to, kind, mode]);
  const totals = new Map<string, { total: number; vat: number }>();
  for (const i of d?.invoices ?? []) {
    if (i.voided_at) continue;
    const t = totals.get(i.currency) ?? { total: 0, vat: 0 };
    const sign = i.kind === 'credit_note' ? -1 : 1;
    t.total += sign * i.total_minor; t.vat += sign * i.vat_minor;
    totals.set(i.currency, t);
  }
  return (
    <div>
      <header class="ph">
        <div><h1>Invoices</h1><p class="muted">Issued automatically: an invoice when a booking is confirmed, a credit note for each refund. Numbers are sequential with no gaps; documents are never edited.</p></div>
        <ModeSwitch mode={mode} set={setMode} n={modes} />
      </header>
      <TestNote mode={mode} />
      <Range from={from} to={to} setFrom={setFrom} setTo={setTo}>
        <label>Type <Select value={kind} onChange={setKind} options={[['', 'All'], ['invoice', 'Invoices'], ['credit_note', 'Credit notes']]} /></label>
        <Downloads path="/invoices" query={`from=${from}&to=${to}&mode=${mode}${kind ? `&kind=${kind}` : ''}`} csv />
      </Range>
      <ErrorBox error={a.error} />
      {totals.size > 0 && <div class="kpis">{[...totals].map(([cur, t]) => <div class="kpi"><span>Net invoiced ({cur})</span><strong>{money(t.total, cur)}</strong><small>VAT shown {money(t.vat, cur)}</small></div>)}</div>}
      <div class="card flush">
        <table class="t max-lg:as-cards">
          <thead><tr><th>Number</th><th>Type</th><th>Issued</th><th>Customer</th><th>Booking</th><th class="n">Total</th><th class="n">VAT</th><ButtonsTh /></tr></thead>
          <tbody>
            {(d?.invoices ?? []).map((i: any) => (
              <tr>
                <td class="nowrap"><a class="ref no-underline hover:underline" href={`${BASE}/invoices/${i.id}/html`} target="_blank" rel="noopener">{i.number}</a></td>
                <td class="nowrap max-lg:order-5 max-lg:text-end">{i.kind === 'invoice' ? 'Invoice' : <Badge tone="warn">Credit note</Badge>}{i.voided_at ? <> <Badge>Void</Badge></> : null}</td>
                <td class="nowrap max-lg:order-4">{i.issued_on}</td>
                <td class="full max-lg:order-3">{i.customer_name}<div class="muted small wrap-anywhere">{i.customer_email}</div></td>
                <td class="max-lg:order-6">{i.booking_id ? <a href={`#/bookings/${i.booking_id}`}>{i.booking_ref}</a> : '—'}</td>
                <td class="n font-semibold max-lg:order-2">{i.kind === 'credit_note' ? '−' : ''}{money(i.total_minor, i.currency)}</td>
                <td class="n max-lg:hidden!">{i.kind === 'credit_note' && i.vat_minor ? '−' : ''}{money(i.vat_minor, i.currency)}</td>
                <td class="n max-lg:order-7"><a href={`${BASE}/invoices/${i.id}/pdf`} aria-label={`Download ${i.number} as PDF`}>PDF</a></td>
              </tr>
            ))}
            {d && !d.invoices.length && <tr><td colSpan={8} class="muted full">No invoices in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- accounting ----------------

function Reports({ from, to, mode, accounts }: { from: string; to: string; mode: Mode; accounts: any[] }) {
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  useEffect(() => { a.run(async () => setD(await get(`/accounting/reports?from=${from}&to=${to}&mode=${mode}`))); }, [from, to, mode]);
  const name = (code: string) => accounts.find((x) => x.code === code)?.name ?? code;
  if (!d) return <ErrorBox error={a.error} />;
  return (
    <div class="stack">
      <div class="grid g2">
        {(d.profitAndLoss as any[]).map((p) => (
          <div class="card flush">
            <h2 class="pad">Profit and loss, {p.currency} <span class="muted small">{d.range.from} to {d.range.to}</span></h2>
            <table class="t compact">
              <tbody>
                <tr class="sec"><td colSpan={2}>Income</td></tr>
                {p.income.map((r: any) => <tr><td>{r.account} {name(r.account)}</td><td class="n">{money(r.amount, p.currency)}</td></tr>)}
                <tr class="sum"><td>Total income</td><td class="n">{money(p.totalIncome, p.currency)}</td></tr>
                <tr class="sec"><td colSpan={2}>Expenses</td></tr>
                {p.expenses.map((r: any) => <tr><td>{r.account} {name(r.account)}</td><td class="n">{money(r.amount, p.currency)}</td></tr>)}
                <tr class="sum"><td>Total expenses</td><td class="n">{money(p.totalExpenses, p.currency)}</td></tr>
                <tr class="grand"><td>{p.profit >= 0 ? 'Profit' : 'Loss'}</td><td class="n">{money(p.profit, p.currency)}</td></tr>
              </tbody>
            </table>
          </div>
        ))}
        {!d.profitAndLoss.length && <div class="card muted">No income or expenses in this period.</div>}
        <div class="card flush">
          <h2 class="pad">VAT <span class="muted small">{d.range.from} to {d.range.to}</span></h2>
          <table class="t compact"><thead><tr><th>Currency</th><th class="n">Charged</th><th class="n">Refunded</th><th class="n">Payable</th></tr></thead>
            <tbody>{(d.vat as any[]).map((v) => <tr><td>{v.currency}</td><td class="n">{money(v.charged, v.currency)}</td><td class="n">{money(v.reversed, v.currency)}</td><td class="n"><strong>{money(v.payable, v.currency)}</strong></td></tr>)}
              {!d.vat.length && <tr><td colSpan={4} class="muted">No VAT in this period.</td></tr>}</tbody></table>
          <p class="pad muted small">From account 2200. Your accountant files the return; this is the figure from the ledger.</p>
        </div>
      </div>
      <div class="card flush">
        <h2 class="pad">Trial balance up to {d.range.to}</h2>
        <table class="t compact max-md:as-cards"><thead><tr><th class="min-w-44">Account</th><th>Currency</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
          <tbody>{(d.trialBalance as any[]).map((r) => <tr><td><a href={`#/accounting/journal?account=${r.account}`}>{r.account}</a> {name(r.account)}</td><td class="max-md:hidden!">{r.currency}</td><td class="n max-md:order-3 max-md:text-start" data-l="Debit">{money(r.debit, r.currency)}</td><td class="n max-md:order-4" data-l="Credit">{money(r.credit, r.currency)}</td><td class="n max-md:order-2 max-md:font-semibold">{money(r.balance, r.currency)}</td></tr>)}
            {[...new Set((d.trialBalance as any[]).map((r) => r.currency))].map((cur) => {
              const rows = (d.trialBalance as any[]).filter((r) => r.currency === cur);
              const dr = rows.reduce((s, r) => s + r.debit, 0), cr = rows.reduce((s, r) => s + r.credit, 0);
              return <tr class="sum"><td>Total</td><td class="max-md:hidden!">{cur}</td><td class="n max-md:order-3 max-md:text-start" data-l="Debit">{money(dr, cur)}</td><td class="n max-md:order-4" data-l="Credit">{money(cr, cur)}</td><td class="n max-md:order-2">{dr === cr ? <Badge tone="ok">balanced</Badge> : <Badge tone="bad">out by {money(dr - cr, cur)}</Badge>}</td></tr>;
            })}
          </tbody></table>
      </div>
    </div>
  );
}

function Journal({ from, to, mode, accounts, account, user }: { from: string; to: string; mode: Mode; accounts: any[]; account: string; user: User }) {
  const [d, setD] = useState<any>(null);
  const [acc, setAcc] = useState(account);
  const [entry, setEntry] = useState<{ date: string; memo: string; lines: { account: string; debit: string; credit: string; currency: string }[] } | null>(null);
  const a = useAsync<void>();
  const load = () => a.run(async () => setD(await get(`/accounting/journal?from=${from}&to=${to}&mode=${mode}${acc ? `&account=${acc}` : ''}`)));
  useEffect(() => { load(); }, [from, to, acc, mode]);
  const active = accounts.filter((x) => !x.archived);
  const newLine = () => ({ account: '', debit: '', credit: '', currency: 'GBP' });
  const sums = entry ? entry.lines.reduce((s, l) => ({ dr: s.dr + (Number(l.debit) || 0), cr: s.cr + (Number(l.credit) || 0) }), { dr: 0, cr: 0 }) : { dr: 0, cr: 0 };
  return (
    <div class="stack">
      <div class="row wrap between">
        <label class="row">Account <select value={acc} onChange={(e) => setAcc((e.target as HTMLSelectElement).value)}><option value="">All accounts</option>{accounts.map((x) => <option value={x.code}>{x.code} {x.name}</option>)}</select></label>
        <div class="row">
          <Downloads path="/accounting/journal" query={`from=${from}&to=${to}&mode=${mode}${acc ? `&account=${acc}` : ''}`} csv />
          {can(user, 'manager') && mode === 'live' && !entry && <button class="b primary" onClick={() => setEntry({ date: today(), memo: '', lines: [newLine(), newLine()] })}>New journal entry</button>}
        </div>
      </div>
      {entry && mode === 'live' && (
        <div class="card">
          <h2>New journal entry</h2>
          <div class="row wrap"><Field label="Date"><input type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: (e.target as HTMLInputElement).value })} /></Field>
            <Field label="Description"><Text value={entry.memo} onInput={(v) => setEntry({ ...entry, memo: v })} placeholder="e.g. Office rent, December" /></Field></div>
          <table class="t compact">
            <thead><tr><th>Account</th><th class="n">Debit</th><th class="n">Credit</th><th>Currency</th><ButtonsTh /></tr></thead>
            <tbody>{entry.lines.map((l, i) => {
              const set = (k: string, v: string) => setEntry({ ...entry, lines: entry.lines.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
              return (
                <tr>
                  <td><select aria-label={`Account, line ${i + 1}`} value={l.account} onChange={(e) => set('account', (e.target as HTMLSelectElement).value)}><option value="">Choose…</option>{active.map((x) => <option value={x.code}>{x.code} {x.name}</option>)}</select></td>
                  <td><input aria-label={`Debit, line ${i + 1}`} inputMode="decimal" class="n" value={l.debit} onInput={(e) => set('debit', (e.target as HTMLInputElement).value)} /></td>
                  <td><input aria-label={`Credit, line ${i + 1}`} inputMode="decimal" class="n" value={l.credit} onInput={(e) => set('credit', (e.target as HTMLInputElement).value)} /></td>
                  <td><input aria-label={`Currency, line ${i + 1}`} class="mono" size={4} maxLength={3} value={l.currency} onInput={(e) => set('currency', (e.target as HTMLInputElement).value.toUpperCase())} /></td>
                  <td>{entry.lines.length > 2 && <button class="b ghost sm" onClick={() => setEntry({ ...entry, lines: entry.lines.filter((_, j) => j !== i) })}>Remove</button>}</td>
                </tr>
              );
            })}
              <tr class="sum"><td>Totals {Math.abs(sums.dr - sums.cr) < 0.005 && sums.dr > 0 ? <Badge tone="ok">balanced</Badge> : <Badge tone="warn">debits must equal credits</Badge>}</td><td class="n">{sums.dr.toFixed(2)}</td><td class="n">{sums.cr.toFixed(2)}</td><td colSpan={2}></td></tr>
            </tbody>
          </table>
          <div class="row" style="margin-top:.6rem">
            <button class="b sm" onClick={() => setEntry({ ...entry, lines: [...entry.lines, newLine()] })}>Add line</button>
            <span class="grow" />
            <button class="b ghost" onClick={() => setEntry(null)}>Cancel</button>
            <button class="b primary" disabled={a.busy} onClick={() => a.run(async () => { await post('/accounting/journal', entry); setEntry(null); await load(); })}>Post entry</button>
          </div>
          <p class="muted small">Posted entries cannot be edited or deleted. To correct a manual entry, reverse it and post a new one. Booking entries change only through the booking (refund or cancellation).</p>
        </div>
      )}
      <ErrorBox error={a.error} />
      <div class="card flush">
        <table class="t compact journal">
          <thead><tr><th>Date</th><th>Description</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th><ButtonsTh /></tr></thead>
          {(d?.entries ?? []).map((e: any) => (
            <tbody class="entry">
              {e.lines.map((l: any, i: number) => (
                <tr>
                  {i === 0 && <td rowSpan={e.lines.length} class="nowrap">{e.date}</td>}
                  {i === 0 && <td rowSpan={e.lines.length}>{e.memo}<div class="muted small">{e.kind}{e.booking_ref ? <>, <a href={`#/bookings/${e.booking_id}`}>{e.booking_ref}</a></> : ''}{e.reverses ? ', reversal' : ''}, by {e.created_by}</div></td>}
                  <td>{l.account} {l.account_name}{l.memo && <div class="muted small">{l.memo}</div>}</td>
                  <td class="n">{l.debit ? money(l.debit, l.currency) : ''}</td>
                  <td class="n">{l.credit ? money(l.credit, l.currency) : ''}</td>
                  {i === 0 && <td rowSpan={e.lines.length} class="actions">{can(user, 'manager') && e.kind === 'manual' && !e.reverses && <button class="b ghost sm" disabled={a.busy} onClick={() => { if (confirm('Post a reversing entry dated today?')) a.run(async () => { await post(`/accounting/journal/${e.id}/reverse`); await load(); }); }}>Reverse</button>}</td>}
                </tr>
              ))}
            </tbody>
          ))}
          {d && !d.entries.length && <tbody><tr><td colSpan={6} class="muted">No entries in this period.</td></tr></tbody>}
        </table>
      </div>
    </div>
  );
}

function Accounts({ accounts, reload, user }: { accounts: any[]; reload: () => void; user: User }) {
  const [n, setN] = useState({ code: '', name: '', type: 'expense' });
  const a = useAsync<void>();
  return (
    <div class="stack">
      <div class="card flush">
        <table class="t compact">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><ButtonsTh /></tr></thead>
          <tbody>{accounts.map((x) => (
            <tr class={x.archived ? 'muted' : ''}><td class="mono">{x.code}</td><td>{x.name} {x.system && <Badge>system</Badge>} {x.archived ? <Badge>archived</Badge> : null}</td><td>{x.type}</td>
              <td class="actions">{can(user, 'manager') && !x.system && <button class="b ghost sm" disabled={a.busy} onClick={() => a.run(async () => { await put(`/accounting/accounts/${x.code}`, { archived: !x.archived }); reload(); })}>{x.archived ? 'Restore' : 'Archive'}</button>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {can(user, 'manager') && (
        <div class="card">
          <h2>Add an account</h2>
          <div class="row wrap">
            <Field label="Code (4 digits)"><Text value={n.code} onInput={(v) => setN({ ...n, code: v })} mono /></Field>
            <Field label="Name"><Text value={n.name} onInput={(v) => setN({ ...n, name: v })} /></Field>
            <Field label="Type"><Select value={n.type} onChange={(v) => setN({ ...n, type: v })} options={['asset', 'liability', 'equity', 'income', 'expense']} /></Field>
            <button class="b primary" style="align-self:flex-end" disabled={a.busy} onClick={() => a.run(async () => { await post('/accounting/accounts', n); setN({ code: '', name: '', type: 'expense' }); reload(); })}>Add</button>
          </div>
          <ErrorBox error={a.error} />
        </div>
      )}
    </div>
  );
}

export function Accounting({ tab, user, query }: { tab?: string; user: User; query: URLSearchParams }) {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [accounts, setAccounts] = useState<any[]>([]);
  const loadAccounts = () => get('/accounting/accounts').then((r) => setAccounts(r.accounts)).catch(() => {});
  useEffect(() => { loadAccounts(); }, []);
  const [mode, setMode, modes] = useMode();
  const t = tab === 'journal' || tab === 'accounts' ? tab : 'reports';
  return (
    <div>
      <header class="ph"><div><h1>Accounting</h1><p class="muted">Double-entry ledger, posted automatically for every sale, supplier cost, card fee and refund. Export to Xero, QuickBooks or a spreadsheet as CSV.</p></div>{t !== 'accounts' && <ModeSwitch mode={mode} set={setMode} n={modes} />}</header>
      <nav class="tabs-a">
        <a class={t === 'reports' ? 'on' : ''} href="#/accounting">Reports</a>
        <a class={t === 'journal' ? 'on' : ''} href="#/accounting/journal">Journal</a>
        <a class={t === 'accounts' ? 'on' : ''} href="#/accounting/accounts">Chart of accounts</a>
      </nav>
      {t !== 'accounts' && <><TestNote mode={mode} /><Range from={from} to={to} setFrom={setFrom} setTo={setTo}>{t === 'reports' && mode && <Downloads path="/accounting/reports" query={`from=${from}&to=${to}&mode=${mode}`} />}</Range></>}
      {t === 'reports' && mode && <Reports from={from} to={to} mode={mode} accounts={accounts} />}
      {t === 'journal' && mode && <Journal from={from} to={to} mode={mode} accounts={accounts} account={query.get('account') || ''} user={user} />}
      {t === 'accounts' && <Accounts accounts={accounts} reload={loadAccounts} user={user} />}
    </div>
  );
}
