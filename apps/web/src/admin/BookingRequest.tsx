/**
 * What staff do with a booking request (a booking saved on the site without payment): talk to the customer, see the full
 * traveller details and passport pictures, check the supplier's price, and complete the booking.
 */
import { useState } from 'preact/hooks';
import type { TeamPayment } from '@gracelink/core/booking';
import { BASE, post } from './api';
import { money } from './sales-ui';
import { Badge, ErrorBox, Fact, Facts, Field, fmtDate, Select, Text, useAsync } from './ui';

type Act = (action: string, body?: unknown, done?: (r: any) => void) => void;

const METHODS = (Object.entries({ bank_transfer: 'Bank transfer', cash: 'Cash', card_terminal: 'Card in the office', other: 'Other' } satisfies Record<TeamPayment, string>)) as [TeamPayment, string][];
const AMOUNT = /^\d{1,9}(\.\d{1,2})?$/;

/** Full passport details and pictures. They stay hidden until asked for, and every look is written to the audit log. */
export function TravellerDetails({ b }: { b: any }) {
  const [people, setPeople] = useState<any[] | null>(null);
  const a = useAsync<void>();
  if (b.pii_erased || b.category === 'tours') return null;
  const show = () => a.run(async () => setPeople((await post(`/bookings/${b.id}/travellers`)).result));
  const passport = (i: number) => b.passports.includes(i) && <a class="b sm" href={`${BASE}/bookings/${b.id}/passport/${i}`} target="_blank" rel="noopener">Open passport picture</a>;
  return (
    <div style="margin-top:.7rem">
      <ErrorBox error={a.error} />
      {!people
        ? <div class="row wrap"><button class="b sm" disabled={a.busy} onClick={show}>Show full traveller details</button>
          {b.passports.length > 0 && <Badge tone="info">{b.passports.length} passport picture{b.passports.length > 1 ? 's' : ''}</Badge>}
          <span class="muted small">Opening them is recorded in the audit log.</span></div>
        : <div class="stack">
          {people.map((p, i) => (
            <Facts>
              <Fact label={b.category === 'hotels' ? `Room ${i + 1}` : `Traveller ${i + 1}`}><strong>{p.title.toUpperCase()} {p.given_name} {p.family_name}</strong> <span class="muted">{p.type.replace(/_/g, ' ')}</span></Fact>
              {p.born_on && <Fact label="Born">{p.born_on}, {p.gender === 'f' ? 'female' : 'male'}{p.nationality ? `, nationality ${p.nationality}` : ''}</Fact>}
              {p.passport && <Fact label="Passport"><strong class="tracking-wide">{p.passport.number}</strong>, {p.passport.country}, expires {p.passport.expires_on}</Fact>}
              {b.passports.includes(i) && <Fact label="Picture">{passport(i)}</Fact>}
            </Facts>
          ))}
          <div><button class="b ghost sm" onClick={() => setPeople(null)}>Hide</button></div>
        </div>}
    </div>
  );
}

export function RequestActions({ b, act, busy, say }: { b: any; act: Act; busy: boolean; say: (m: string) => void }) {
  const sell = (b.sell_minor / 100).toFixed(2);
  const [how, setHow] = useState<'supplier' | 'self'>(b.can_order ? 'supplier' : 'self');
  const [paid, setPaid] = useState(sell);
  const [method, setMethod] = useState<TeamPayment>('bank_transfer');
  const [cost, setCost] = useState((b.supplier_minor / 100).toFixed(2));
  const [ref, setRef] = useState('');
  const [tickets, setTickets] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [price, setPrice] = useState<any>(null);
  const hotel = b.category === 'hotels', flight = b.category === 'flights';
  const paidOk = AMOUNT.test(paid.trim()) && Number(paid) > 0;
  const paidMinor = Math.round(Number(paid) * 100);
  const loss = price && paidOk && paidMinor < price.amount_minor;
  const phone = b.phone.replace(/\D/g, '');
  const hello = `Hello ${b.lead_name}, this is GraceLink Travel about your booking ${b.ref} (${b.summary}).`;
  return (
    <div class="card">
      <h2>Complete this request</h2>
      <p class="muted small">{b.request_sent_at ? `The customer opened WhatsApp to send it on ${fmtDate(b.request_sent_at)}.` : 'The customer has not pressed "Send booking" yet. You can contact them yourself.'} Nothing was charged and nothing is booked yet.</p>
      <div class="stack">
        <div class="row wrap"><a class="b" href={`https://wa.me/${phone}?text=${encodeURIComponent(hello)}`} target="_blank" rel="noopener">Message the customer on WhatsApp</a></div>
        {b.can_order && (
          <div class="seg-tabs" role="group" aria-label="How do you book it?">
            <button type="button" class={how === 'supplier' ? 'on' : ''} aria-pressed={how === 'supplier'} onClick={() => setHow('supplier')}>Book with the supplier here</button>
            <button type="button" class={how === 'self' ? 'on' : ''} aria-pressed={how === 'self'} onClick={() => setHow('self')}>I booked it myself</button>
          </div>
        )}
        {how === 'supplier' && b.can_order && (
          <fieldset>
            <legend>1. Check the price</legend>
            <p class="muted small">Supplier offers run out quickly. This asks for today's price, and searches the same {hotel ? 'room' : 'flights'} again when the offer has run out.</p>
            <button class="b" disabled={busy} onClick={() => act('request-check', {}, (r) => { setPrice(r.result); setCost((r.result.amount_minor / 100).toFixed(2)); })}>{busy ? 'Please wait…' : price ? 'Check again' : 'Check the price now'}</button>
            {price && (
              <p style="margin:.6rem 0 0"><strong>{money(price.amount_minor, price.currency)}</strong> from the supplier{price.amount_minor !== price.was_minor ? ` (was ${money(price.was_minor, price.currency)})` : ', unchanged'}. The customer saw {money(b.sell_minor, b.currency)}.{price.room ? ` Room: ${price.room}.` : ''}
                {price.expires_at ? <span class="muted small"> Valid until {fmtDate(Date.parse(price.expires_at))}.</span> : null}</p>
            )}
          </fieldset>
        )}
        <fieldset>
          <legend>{how === 'supplier' ? '2. Payment' : 'Payment and booking'}</legend>
          <div class="grid g2">
            <Field label={`Customer pays (${b.currency})`}><input inputMode="decimal" value={paid} onInput={(e) => setPaid((e.target as HTMLInputElement).value)} /></Field>
            <Field label="Paid by"><Select value={method} onChange={setMethod} options={METHODS} /></Field>
            {how === 'self' && <>
              <Field label={`It cost you (${b.supplier_currency})`}><input inputMode="decimal" value={cost} onInput={(e) => setCost((e.target as HTMLInputElement).value)} /></Field>
              <Field label={hotel ? 'Hotel confirmation number' : 'Airline reference (PNR)'}><Text mono value={ref} onInput={setRef} /></Field>
              {flight && (b.passengers as any[]).map((p, i) => <Field label={`E-ticket of ${p.name} (optional)`}><Text mono value={tickets[i] ?? ''} onInput={(v) => { const n = [...tickets]; n[i] = v; setTickets(n); }} /></Field>)}
            </>}
          </div>
          {loss && <p class="warn-box" style="margin:.5rem 0">The customer pays less than the supplier's price: you lose {money(price.amount_minor - paidMinor, b.currency)}.</p>}
          {how === 'supplier' && b.can_order
            ? <button class="b primary" disabled={busy || !price || !paidOk} onClick={() => { if (confirm(`Book this ${hotel ? 'room' : 'flight'} for ${money(price.amount_minor, price.currency)} now?${b.test_mode ? ' It is a test booking: no real money.' : ' The supplier takes the money from your balance.'}\n\nHave you received ${paid} ${b.currency} from the customer?`)) act('request-order', { paid: paid.trim(), method, cost_minor: price.amount_minor }, (r) => say(r.result.status === 'confirmed' ? 'Booked. The invoice is ready below.' : 'Sent to the supplier. See the status above.')); }}>Book with the supplier</button>
            : <button class="b primary" disabled={busy || !paidOk || !AMOUNT.test(cost.trim()) || ref.trim().length < 3} onClick={() => { if (confirm(`Mark ${b.ref} as booked with reference ${ref.trim()}? The invoice is issued and the customer sees the booking as confirmed.`)) act('request-complete', { paid: paid.trim(), method, cost: cost.trim(), reference: ref.trim(), tickets: Array.from(tickets, (t) => (t ?? '').trim()) }, () => say('Completed. The invoice is ready below.')); }}>Mark as booked</button>}
          {how === 'supplier' && b.can_order && !price && <span class="muted small">Check the price first.</span>}
        </fieldset>
        <fieldset>
          <legend>Not going ahead</legend>
          <div class="row wrap"><input class="grow min-w-44!" placeholder="Reason, for your team" aria-label="Reason, for your team" value={reason} onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
            <button class="b danger" disabled={busy || reason.trim().length < 3} onClick={() => { if (confirm('Close this request as not booked? The traveller details are erased 30 days later.')) act('request-close', { reason: reason.trim() }, () => say('Request closed.')); }}>Close request</button></div>
        </fieldset>
      </div>
    </div>
  );
}
