/** Bookings in the admin panel: the list, and one booking with everything staff do with it. */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BASE, can, get, post, type User } from './api';
import { RequestActions, TravellerDetails } from './BookingRequest';
import { Icon } from './icons';
import { useMode, type Mode } from './mode';
import { dayName, daysAgo, DisputeLine, disputeLabel, ModeSwitch, money, MoneyAlerts, Range, STATUS, StatusBadge, statusOf, stripeLink, ticketTime, today } from './sales-ui';
import { SendMail } from './SendMail';
import { Back, Badge, ButtonsTh, ErrorBox, Fact, Facts, Field, fmtDate, shortDate, Text, useAsync } from './ui';

export function Bookings({ query }: { query: URLSearchParams }) {
  const [mode, chooseMode, modes] = useMode(query.get('mode'));
  const setMode = (m: Mode) => { chooseMode(m); setPage(1); };
  const [status, setStatus] = useState(query.get('status') || '');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(daysAgo(89));
  const [to, setTo] = useState(today());
  const [page, setPage] = useState(1);
  const [d, setD] = useState<any>(null);
  const a = useAsync<void>();
  const load = () => mode && a.run(async () => {
    const p = new URLSearchParams({ from, to, page: String(page), mode });
    if (status) p.set('status', status);
    if (q.trim()) p.set('q', q.trim());
    setD(await get('/bookings?' + p));
  });
  // what is typed is looked for as soon as the typing stops
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [status, from, to, page, mode, q]);
  return (
    <div>
      <header class="ph">
        <div><h1>Bookings</h1><p class="muted">{import.meta.env.PUBLIC_TRYPORA_PREVIEW === '1' ? 'Browse sample trips or filter by booking status.' : 'Every booking made on the site. Open a booking request to complete it.'}</p></div>
        <ModeSwitch mode={mode} set={setMode} n={modes} />
      </header>
      <MoneyAlerts alerts={d?.alerts} />
      {d?.other_requests > 0 && !d.counts.requested && (
        <div class="warn-box row wrap mb-4"><span class="grow">{d.other_requests} booking request{d.other_requests > 1 ? 's' : ''} made with {mode === 'live' ? 'test' : 'live'} supplier keys {d.other_requests > 1 ? 'are' : 'is'} waiting.</span>
          <button class="b sm" onClick={() => { setMode(mode === 'live' ? 'test' : 'live'); setStatus('requested'); }}>Show {d.other_requests > 1 ? 'them' : 'it'}</button></div>
      )}
      <Range from={from} to={to} setFrom={(v) => { setFrom(v); setPage(1); }} setTo={(v) => { setTo(v); setPage(1); }}>
        <label class="grow max-w-lg">Search <input type="search" class="w-full!" placeholder="Reference, email, name, airline or hotel ref" value={q} onInput={(e) => { setQ((e.target as HTMLInputElement).value); setPage(1); }} /></label>
      </Range>
      {d && (
        <div class="seg-tabs" role="group" aria-label="Status">
          <button type="button" aria-pressed={!status} class={!status ? 'on' : ''} onClick={() => { setStatus(''); setPage(1); }}>All</button>
          {Object.entries(STATUS).filter(([k]) => d.counts[k] || status === k).map(([k, v]) => (
            <button type="button" aria-pressed={status === k} class={status === k ? 'on' : ''} onClick={() => { setStatus(k); setPage(1); }}>{v.label}{d.counts[k] ? <span class="cnt">{d.counts[k]}</span> : null}</button>
          ))}
        </div>
      )}
      <ErrorBox error={a.error} />
      <div class={'card flush' + (a.busy && d ? ' opacity-60' : '')} aria-busy={a.busy}>
        {d && !d.bookings.length ? <div class="empty"><h2>No bookings here</h2><p class="muted">{q || status ? 'Nothing matches. Try another word, status or period.' : 'New bookings show here as soon as a customer makes one.'}</p></div> : (
          <table class="t booking-grid max-lg:as-cards">
            <thead><tr><th>Reference</th><th>Trip</th><th>Customer</th><th>Status</th><th class="n">Sale</th><th class="n">Margin</th><th>Created</th></tr></thead>
            <tbody>
              {(d?.bookings ?? []).map((b: any) => (
                <tr class="clickable" onClick={(e) => { if (!(e.target as Element).closest('a')) location.hash = `#/bookings/${b.id}`; }}>
                  <td><a href={`#/bookings/${b.id}`} class="font-bold tracking-wide no-underline hover:underline">{b.ref}</a>{b.supplier_ref && <div class="muted small">{b.category === 'hotels' ? 'Hotel ref' : 'PNR'} {b.supplier_ref}</div>}</td>
                  <td class="full max-lg:order-3">{b.summary}</td>
                  <td class="full max-lg:order-4">{b.lead_name}<div class="muted small wrap-anywhere">{b.email}</div></td>
                  <td class="end max-lg:order-2"><StatusBadge s={statusOf(b)} />{import.meta.env.PUBLIC_TRYPORA_PREVIEW !== '1' && statusOf(b) === 'requested' && <div class="muted small">{b.request_sent_at ? 'sent on WhatsApp' : 'not sent on WhatsApp yet'}</div>}{b.error && <div class="muted small trunc" title={b.error}>{b.error}</div>}</td>
                  <td class="n font-semibold max-lg:order-6">{money(b.sell_minor, b.currency)}</td>
                  <td class="n max-lg:hidden!">{money(b.sell_minor - b.supplier_minor, b.currency)}</td>
                  <td class="nowrap text-muted max-lg:order-5" title={fmtDate(b.created_at)}>{shortDate(b.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {d && (d.more || page > 1) && (
        <div class="row">
          <button class="b sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><Icon name="back" size={14} /> Newer</button>
          <span class="muted">Page {page}</span>
          <button class="b sm" disabled={!d.more} onClick={() => setPage(page + 1)}>Older <Icon name="chevron" size={14} /></button>
        </div>
      )}
    </div>
  );
}

function Act({ label, busy, onClick, tone, confirmText }: { label: string; busy: boolean; onClick: () => void; tone?: 'primary' | 'danger'; confirmText?: string }) {
  return <button class={'b ' + (tone ?? '')} disabled={busy} onClick={() => { if (!confirmText || confirm(confirmText)) onClick(); }}>{label}</button>;
}

/** Where a supplier refund goes, in words. */
const REFUND_TO: Record<string, string> = { customer: 'the customer\'s card, directly', balance: 'your supplier balance', account: 'the card or credit line you pay the supplier with', voucher: 'an airline voucher (not money)' };

/** One direction of a flight, as on a departure board. */
function Leg({ from, to, at, notes }: { from: string; to: string; at?: string; notes: (string | false | null | undefined)[] }) {
  return (
    <div class="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md bg-inset px-4 py-3">
      <div class="flex items-center gap-2.5 text-xl font-semibold tracking-tight">{from} <span class="text-gold"><Icon name="flights" /></span><span class="sr"> to </span> {to}</div>
      <div class="min-w-0"><div class="font-semibold">{ticketTime(at)}</div><div class="text-sm break-words text-muted">{notes.filter(Boolean).join(', ')}</div></div>
    </div>
  );
}

/** A card with a table to its edges. */
const Papers = ({ title, children }: { title: string; children: ComponentChildren }) => <div class="card flush"><h2 class="mt-0 mb-1 px-5 pt-4">{title}</h2>{children}</div>;

export function BookingDetail({ id, user }: { id: string; user: User }) {
  const [b, setB] = useState<any>(null);
  const [cancelQuote, setCancelQuote] = useState<any>(null);
  const [refund, setRefund] = useState({ amount: '', reason: '' });
  const [orderId, setOrderId] = useState('');
  const [note, setNote] = useState('');
  const [writing, setWriting] = useState(false);
  const [msg, setMsg] = useState('');
  const a = useAsync<void>();
  const load = () => a.run(async () => setB((await get(`/bookings/${id}`)).booking));
  useEffect(() => { load(); }, [id]);
  const act = (action: string, body: unknown = {}, done?: (r: any) => void) => a.run(async () => {
    setMsg('');
    const r = await post(`/bookings/${id}/${action}`, body);
    setB(r.booking);
    done?.(r);
  });
  if (!b) return <div><Back href="#/bookings">Bookings</Back><ErrorBox error={a.error} />{a.busy && <p class="muted" role="status">Loading…</p>}</div>;
  const manager = can(user, 'manager');
  const refundable = b.sell_minor - b.refunded_minor;
  const charge = (b.payments as any[]).find((p) => p.kind === 'charge');
  const hotel = b.category === 'hotels', tour = b.category === 'tours';
  const failedRefunds = (b.payments as any[]).filter((p) => p.kind === 'refund' && p.status === 'failed' && !p.handled_at);
  // the customer paid the supplier: no capture, refund or invoice of our own
  const hosted = b.pay_mode === 'supplier', payee = tour ? 'Viator' : 'LiteAPI';
  // no card involved: the customer pays the team
  const team = b.pay_mode === 'team', open = statusOf(b) === 'requested';
  const o = b.offer;
  const stops = (n: number | null | undefined) => (n == null ? '' : n === 0 ? 'direct' : n === 1 ? '1 stop' : `${n} stops`);
  return (
    <div>
      <Back href="#/bookings">Bookings</Back>
      <header class="ph">
        <div>
          <h1 class="row wrap"><span class="tracking-wide">{b.ref}</span> <StatusBadge s={statusOf(b)} /> {b.test_mode ? <Badge tone="warn">Test mode</Badge> : null}</h1>
          <p class="muted">{b.summary}. Created {fmtDate(b.created_at)}{b.confirmed_at ? `, confirmed ${fmtDate(b.confirmed_at)}` : ''}.</p>
        </div>
        {b.confirmed_at && ['confirmed', 'cancelled'].includes(b.status) ? (
          <div class="row wrap">
            <a class="b" href={`${BASE}/bookings/${b.id}/pdf`}>Confirmation PDF</a>
            <a class="b" href={`${BASE}/bookings/${b.id}/pdf?lang=ar`}>Confirmation PDF in Arabic</a>
          </div>
        ) : null}
      </header>
      {b.error && <div class={(b.status === 'needs_attention' ? 'err' : 'warn-box') + ' mb-3'}>{b.error}</div>}
      {(b.disputes as any[]).filter((d) => d.status.endsWith('needs_response')).map((d) => (
        <div class="err mb-3" role="alert"><DisputeLine d={d} /> Do not refund this payment as well: you could pay twice.</div>
      ))}
      {failedRefunds.map((p) => (
        <div class="err mb-3" role="alert">
          A refund of <strong>{money(p.amount_minor, p.currency)}</strong> failed: the customer has not received it, and its credit note is void. Refund again below, or pay the customer another way and record that under <a href="#/accounting">Accounting</a>.
          {manager && <div class="mt-2"><Act label="Dealt with, hide this" busy={a.busy} confirmText="Has the customer been paid another way?" onClick={() => act('refund-handled')} /></div>}
        </div>
      ))}
      {msg && <p class="okmsg mb-3!" role="status">{msg}</p>}
      <ErrorBox error={a.error} />
      <div class="kpis">
        <div class="kpi"><span>{team && !charge ? 'Price shown' : 'Customer paid'}</span><strong>{money(b.sell_minor, b.currency)}</strong><small>{charge ? (team ? `by ${charge.reason?.replace(/_/g, ' ')}` : `card ${charge.status}`) : 'no payment yet'}</small></div>
        <div class="kpi"><span>Supplier cost</span><strong>{hosted && b.commission_minor == null ? '—' : money(b.supplier_minor, b.supplier_currency)}</strong><small class="break-words">{b.supplier}{b.supplier_order_id ? `, ${b.supplier_order_id}` : ''}</small></div>
        {hosted
          ? <div class="kpi"><span>Your commission</span><strong>{b.commission_minor == null ? '—' : money(b.commission_minor, b.currency)}</strong><small>{b.commission_minor == null ? `${payee} did not state it: see its dashboard` : `paid out by ${payee}`}</small></div>
          : <div class="kpi"><span>Margin</span><strong>{money(b.sell_minor - b.supplier_minor, b.currency)}</strong><small>VAT inside {money(b.vat_minor, b.currency)}</small></div>}
        {hosted
          ? <div class="kpi"><span>Card payment</span><strong>{payee}</strong><small>refunded {money(b.refunded_minor, b.currency)}</small></div>
          : team ? <div class="kpi"><span>Refunded</span><strong>{money(b.refunded_minor, b.currency)}</strong><small>recorded by your team</small></div>
          : <div class="kpi"><span>Card fee</span><strong>{money(b.fee_minor, b.currency)}</strong><small>refunded {money(b.refunded_minor, b.currency)}</small></div>}
      </div>
      <div class="grid items-start gap-4 min-[1101px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div class="stack">
          <div class="card">
            <h2>Trip</h2>
            {!hotel && !tour && (
              <div class="mb-3 grid gap-2">
                <Leg from={o.origin} to={o.destination} at={o.depart_at} notes={[`${o.airline_name || o.airline} ${o.flight_number ?? ''}`.trim(), o.operated_by && `operated by ${o.operated_by}`, stops(o.stops)]} />
                {o.return_depart_at && <Leg from={o.destination} to={o.origin} at={o.return_depart_at} notes={[[o.return_airline && (o.return_airline_name || o.return_airline), o.return_flight_number].filter(Boolean).join(' '), o.return_operated_by && `operated by ${o.return_operated_by}`]} />}
              </div>
            )}
            <Facts>
              {hotel && <>
                <Fact label="Hotel">{o.hotel_name}{o.stars ? `, ${o.stars}★` : ''}<div class="muted small">{[o.address, o.city].filter(Boolean).join(', ')}</div></Fact>
                <Fact label="Stay">{dayName(o.check_in)} to {dayName(o.check_out)}</Fact>
                <Fact label="Room">{[o.rooms ? `${o.rooms} room${o.rooms > 1 ? 's' : ''}, ${o.guests || o.rooms} guest${(o.guests || o.rooms) > 1 ? 's' : ''}` : '', o.room_name, o.board].filter(Boolean).join(', ')}</Fact>
              </>}
              {tour && <>
                <Fact label="Tour">{o.title}<div class="muted small mono">{o.tour?.code}</div></Fact>
                <Fact label="Date">{[o.tour?.date && dayName(o.tour.date), o.tour?.start_time, o.tour?.option_title].filter(Boolean).join(', ')}</Fact>
                <Fact label="Travellers">{((b.tour?.pax ?? o.tour?.pax ?? []) as any[]).map((p) => `${p.count} × ${p.band.toLowerCase()}`).join(', ')}{o.tour?.language ? `, ${o.tour.language.language} (${o.tour.language.type.toLowerCase()})` : ''}</Fact>
                {b.tour?.pickup && <Fact label="Pickup">{b.tour.pickup}</Fact>}
                {o.tour?.extras?.length > 0 && <Fact label="Paid on the day">{(o.tour.extras as any[]).map((x) => `${x.name}: ${x.amount} ${x.currency}`).join(', ')}</Fact>}
                {b.voucher && <Fact label="Ticket">{b.voucher.restricted ? 'Sent only to the customer\'s email address by Viator. Do not share its link.' : /^https:\/\//.test(b.voucher.url) ? <a href={b.voucher.url} target="_blank" rel="noopener noreferrer">Open ticket ({b.voucher.format})</a> : '—'}</Fact>}
                {b.status === 'booking' && b.next_check_at && <Fact label="Next check">{fmtDate(b.next_check_at)} <span class="muted small">The operator may take up to 72 hours to confirm.</span></Fact>}
              </>}
              {!hotel && !tour && o.baggage && <Fact label="Baggage">{o.baggage}</Fact>}
              <Fact label={tour ? 'Viator booking' : hotel ? 'Hotel confirmation' : 'Airline reference'}><strong class="tracking-wide">{b.supplier_ref || '—'}</strong></Fact>
              <Fact label={tour ? 'Cancellation' : hotel ? 'Cancellation and hotel rules' : 'Fare rules'}>{(b.conditions as string[]).length ? (b.conditions as string[]).map((x) => <div>{x}</div>) : '—'}</Fact>
            </Facts>
          </div>
          <div class="card">
            <h2>{tour ? 'Booked by' : hotel ? 'Guests' : 'Passengers'} {b.pii_erased && <Badge>{tour ? 'answers erased' : 'passport data erased'}</Badge>}</h2>
            <ul class="m-0 grid list-none gap-2 p-0">
              {(b.passengers as any[]).map((p, i) => (
                <li class="rounded-md bg-inset px-4 py-3">
                  <div class="flex flex-wrap items-baseline justify-between gap-x-4"><strong class="break-words">{p.name}</strong><span class="text-sm text-muted">{p.type.replace(/_/g, ' ')}</span></div>
                  {!hotel && !tour && (
                    <dl class="mt-1.5 mb-0 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4 [&_dd]:m-0 [&_dd]:break-words [&_dt]:text-muted">
                      {manager && <><div><dt>Born</dt><dd>{p.born_on || '—'}</dd></div><div><dt>Nationality</dt><dd>{p.nationality || '—'}</dd></div><div><dt>Passport</dt><dd>{p.passport ? <>{p.passport.number} <span class="text-muted">({p.passport.country}, until {p.passport.expires_on})</span></> : '—'}</dd></div></>}
                      <div><dt>E-ticket</dt><dd>{(b.tickets as any[]).filter((t) => t.passenger === i).map((t) => t.number).join(', ') || '—'}</dd></div>
                    </dl>
                  )}
                </li>
              ))}
            </ul>
            {tour && b.tour?.answers?.length > 0 && <><h3>Answers for the operator</h3><Facts>{(b.tour.answers as any[]).map((x) => <Fact label={`${x.question.replace(/^TRANSFER_/, '').replace(/_/g, ' ').toLowerCase()}${x.travelerNum ? ` (traveller ${x.travelerNum})` : ''}`}>{x.question === 'PICKUP_POINT' && b.tour.pickup && x.unit !== 'FREETEXT' ? b.tour.pickup : x.answer}{x.unit && !['FREETEXT', 'LOCATION_REFERENCE'].includes(x.unit) ? ` ${x.unit}` : ''}</Fact>)}</Facts></>}
            {tour && b.tour?.hidden_answers > 0 && <p class="muted small">{b.tour.hidden_answers} private answer(s), such as passport details, dates of birth or weight, went to the operator and are not shown here.</p>}
            <p class="mt-3 mb-0 flex flex-wrap gap-x-5 gap-y-1"><a href={`mailto:${b.email}`} class="break-all">{b.email}</a><a href={`tel:${b.phone}`}>{b.phone}</a></p>
            {manager && !tour && <TravellerDetails key={b.id} b={b} />}
          </div>
          <Papers title="Payments">
            {!b.payments.length ? <p class="m-0 px-5 pb-4 text-muted">No payment yet</p> : (
              <div class="overflow-x-auto"><table class="t compact"><thead><tr><th>Type</th><th>Status</th><th class="n">Amount</th><th>Reference</th><th>When</th></tr></thead>
                <tbody>{(b.payments as any[]).map((p) => <tr><td>{p.kind}</td><td>{p.status}</td><td class="n">{money(p.amount_minor, p.currency)}</td><td class="small break-words">{p.provider_ref}{p.reason && <div class="muted">{p.reason}</div>}</td><td class="nowrap">{fmtDate(p.created_at)}</td></tr>)}</tbody></table></div>
            )}
          </Papers>
          {b.disputes.length > 0 && (
            <Papers title="Card disputes (chargebacks)">
              <div class="overflow-x-auto"><table class="t compact"><thead><tr><th>Status</th><th>Reason</th><th class="n">Amount</th><th>Reply before</th><ButtonsTh /></tr></thead>
                <tbody>{(b.disputes as any[]).map((d) => <tr><td><Badge tone={disputeLabel(d.status).tone}>{disputeLabel(d.status).label}</Badge></td><td>{d.reason.replace(/_/g, ' ')}</td><td class="n">{money(d.amount_minor, d.currency)}</td><td class="nowrap">{d.due_by ? fmtDate(d.due_by) : '—'}</td><td><a href={stripeLink(d)} target="_blank" rel="noopener">Open in Stripe</a></td></tr>)}</tbody></table></div>
              <p class="pad muted small">The books are not changed for a dispute. If you lose it, record the amount and Stripe's fee under <a href="#/accounting">Accounting</a>.</p>
            </Papers>
          )}
          <Papers title="Invoices and credit notes">
            {!b.invoices.length ? <p class="m-0 px-5 pb-4 text-muted">{hosted ? `None: the customer paid ${payee}, which is the seller on the card statement.` : 'Issued automatically when the booking is confirmed.'}</p> : (
              <div class="overflow-x-auto"><table class="t compact"><tbody>{(b.invoices as any[]).map((i) => <tr><td class="nowrap"><a href={`${BASE}/invoices/${i.id}/html`} target="_blank" rel="noopener">{i.number}</a></td><td>{i.kind === 'invoice' ? 'Invoice' : 'Credit note'}{i.voided_at ? <> <Badge>Void</Badge></> : null}</td><td class="nowrap">{i.issued_on}</td><td class="n">{money(i.total_minor, i.currency)}</td><td class="n"><a href={`${BASE}/invoices/${i.id}/pdf`} aria-label={`Download ${i.number} as PDF`}>PDF</a></td></tr>)}</tbody></table></div>
            )}
          </Papers>
          <Papers title="Journal entries">
            {!b.journal.length ? <p class="m-0 px-5 pb-4 text-muted">Posted automatically when the booking is confirmed.</p> : (
              <div class="overflow-x-auto"><table class="t compact"><thead><tr><th>Date</th><th>Type</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead>
                <tbody>{(b.journal as any[]).map((l) => <tr><td class="nowrap">{l.date}</td><td>{l.kind}</td><td>{l.account} <span class="muted">{l.account_name}</span></td><td class="n">{l.debit ? money(l.debit, l.currency) : ''}</td><td class="n">{l.credit ? money(l.credit, l.currency) : ''}</td></tr>)}</tbody></table></div>
            )}
          </Papers>
        </div>
        <div class="stack">
          {manager && open && <RequestActions key={b.id} b={b} act={act} busy={a.busy} say={setMsg} />}
          {manager && !open && (
            <div class="card has-[>.stack:empty]:hidden">
              <h2>Actions</h2>
              <div class="stack">
                {(b.status === 'awaiting_payment' || b.status === 'authorized' || b.status === 'expired') && !tour && !team && (
                  <div><Act label="Check payment and continue" busy={a.busy} confirmText={hosted ? 'Ask LiteAPI to book with this payment? If the customer has not paid, the booking is closed as failed.' : undefined} onClick={() => act('advance', {}, () => setMsg(hosted ? 'Checked with LiteAPI.' : 'Checked with Stripe.'))} /><p class="muted small mt-2 mb-0">{hosted ? 'For a customer who says they paid. LiteAPI only books when it has the payment.' : 'Asks Stripe whether the customer paid, then books with the supplier.'}</p></div>
                )}
                {b.supplier_order_id && <div><Act label={tour ? 'Refresh from Viator' : hotel ? 'Refresh from hotel supplier' : 'Refresh from airline'} busy={a.busy} onClick={() => act('sync', {}, () => setMsg('Synced with the supplier.'))} /></div>}
                {b.status === 'needs_attention' && (
                  <fieldset>
                    <legend>Resolve</legend>
                    <p class="muted small">Ask the supplier first. If it cannot tell, look for an order with reference <strong>{b.ref}</strong> in the supplier dashboard. {tour ? 'Viator says within minutes whether it knows the booking. If it is not there, close it as not booked: Viator has then not charged the card.' : 'If there is one, attach it and the card is charged. If there is none, release the card hold.'}</p>
                    {(b.supplier_order_id || b.supplier === 'liteapi_hotels' || b.supplier === 'duffel_stays' || tour) && <Act label="Ask the supplier and finish" busy={a.busy} tone="primary" confirmText="Ask the supplier about this booking? If it is confirmed there, it is finished here too." onClick={() => act('resolve', {}, (r) => setMsg(r.result?.message || 'Checked with the supplier.'))} />}
                    <div class="row wrap"><input class="grow mono min-w-44!" placeholder="Supplier order or booking id" aria-label="Supplier order or booking id" value={orderId} onInput={(e) => setOrderId((e.target as HTMLInputElement).value)} />
                      <Act label={tour || team ? 'Attach' : 'Attach and charge'} busy={a.busy || !orderId} tone="primary" confirmText={tour ? 'Attach this Viator booking?' : team ? 'Attach this order and confirm the booking?' : 'Attach this order and charge the customer\'s card?'} onClick={() => act('attach-order', { order_id: orderId.trim() }, () => setMsg('Order attached.'))} /></div>
                    {!b.supplier_order_id && <Act label={team ? 'Not booked: open the request again' : tour ? 'Close as not booked' : 'Release card hold (not booked)'} busy={a.busy} tone="danger" confirmText={team ? 'Are you sure the supplier has no order for this booking? It can then be booked again.' : tour ? 'Close this booking as not booked? Ask Viator first: if the booking exists there, the customer has paid.' : 'Release the card authorisation and close this booking as failed?'} onClick={() => act('release', {}, () => setMsg(team ? 'The request is open again.' : tour ? 'Closed as not booked.' : 'Card hold released.'))} />}
                  </fieldset>
                )}
                {(b.status === 'confirmed' || b.status === 'needs_attention') && b.supplier_order_id && (
                  <fieldset>
                    <legend>{tour ? 'Cancel the tour' : hotel ? 'Cancel the hotel booking' : 'Cancel with the airline'}</legend>
                    {!cancelQuote ? <Act label="Get cancellation quote" busy={a.busy} onClick={() => act('cancel-quote', {}, (r) => setCancelQuote(r.result))} /> : (
                      <>
                        <p>The supplier refunds <strong>{money(cancelQuote.refund_minor, cancelQuote.currency || b.supplier_currency)}</strong> to <strong>{REFUND_TO[cancelQuote.refund_to] || cancelQuote.refund_to || '—'}</strong>{cancelQuote.expires_at ? `, quote valid until ${fmtDate(Date.parse(cancelQuote.expires_at))}` : ''}.</p>
                        <p class="muted small">This cancels the {tour ? 'tour' : hotel ? 'room' : 'tickets'}. {cancelQuote.estimated ? 'The refund is an estimate until the cancellation is done. ' : ''}{hosted ? `${payee} refunds the customer.` : 'Refund the customer separately below.'}</p>
                        <div class="row wrap"><Act label="Confirm cancellation" busy={a.busy} tone="danger" confirmText={`Cancel the ${tour ? 'tour' : hotel ? 'hotel' : 'airline'} booking? This cannot be undone.`} onClick={() => act('cancel-confirm', { quote_id: cancelQuote.quote_id }, (r) => { setCancelQuote(null); setMsg(r.result?.pending ? 'Cancellation requested. The supplier has not confirmed it yet: use Refresh later.' : 'Booking cancelled with the supplier.'); })} />
                          <button class="b ghost" onClick={() => setCancelQuote(null)}>Keep booking</button></div>
                      </>
                    )}
                  </fieldset>
                )}
                {!hosted && charge?.status === 'captured' && refundable > 0 && (
                  <fieldset>
                    <legend>Refund the customer</legend>
                    {team && <p class="muted small">Send the money back yourself first (bank transfer, cash…), then record it here. A credit note is issued.</p>}
                    <div class="grid g3">
                      <Field label={`Amount (max ${money(refundable, b.currency)})`}><input inputMode="decimal" placeholder="0.00" value={refund.amount} onInput={(e) => setRefund({ ...refund, amount: (e.target as HTMLInputElement).value })} /></Field>
                      <Field label="Reason (on the credit note)"><Text value={refund.reason} onInput={(v) => setRefund({ ...refund, reason: v })} /></Field>
                    </div>
                    <div class="row wrap"><Act label={team ? 'Record the refund' : 'Refund to card'} busy={a.busy || !refund.amount || refund.reason.trim().length < 3} tone="primary"
                      confirmText={team ? `Have you sent ${refund.amount} ${b.currency} back to the customer? A credit note is issued.` : `Refund ${refund.amount} ${b.currency} to the customer's card? A credit note is issued.`}
                      onClick={() => act('refund', { ...refund, seen: b.refunded_minor }, (r) => { setRefund({ amount: '', reason: '' }); setMsg(`Refunded. Credit note ${r.result.credit_note}.`); })} />
                      <button class="b ghost sm" onClick={() => setRefund({ ...refund, amount: (refundable / 100).toFixed(2) })}>Full amount</button></div>
                  </fieldset>
                )}
                {(b.status === 'confirmed' || (b.status === 'failed' && !team)) && <div><Act label="Resend email to customer" busy={a.busy} onClick={() => act('resend-email', {}, (r) => (r.result.sent ? setMsg('Email sent (see history).') : a.setError(new Error(`Email not sent: ${r.result.why}`))))} /></div>}
              </div>
            </div>
          )}
          {manager && (
            <div class="card">
              <h2>Email the customer</h2>
              {writing ? <SendMail target={{ booking_id: b.id }} to={b.email} subject={`Your booking ${b.ref}`} papers={{ confirmation: !!b.confirmed_at && ['confirmed', 'cancelled'].includes(b.status), invoice: (b.invoices as any[]).some((i) => i.kind === 'invoice') }} onSent={load} onCancel={() => setWriting(false)} />
                : <button class="b" onClick={() => setWriting(true)}>Write an email</button>}
            </div>
          )}
          <div class="card">
            <h2>History</h2>
            {manager && (
              <form class="row mb-4" onSubmit={(e) => { e.preventDefault(); if (note.trim()) act('note', { text: note }, () => setNote('')); }}><input class="grow" placeholder="Add a note for the team" aria-label="Add a note for the team" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
                <button class="b" disabled={!note.trim() || a.busy}>Add</button></form>
            )}
            <ol class="timeline">
              {[...(b.events as any[])].reverse().map((e) => (
                <li class={'ev-' + e.type}><div class="muted small">{fmtDate(e.at)}, {e.actor}</div><div class="break-words whitespace-pre-wrap">{e.message}</div></li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
