/**
 * Booking requests: a booking saved on the site without any payment (pay_mode "team"). The customer sends its reference
 * to GraceLink on WhatsApp; staff agree the payment and complete it here, either by hand ("I booked it myself") or by
 * ordering from the supplier with the saved travellers. Nothing is ordered or spent without a staff member pressing the button.
 */
import { fromMinor, isGuest, SupplierRefusedError, type AdapterContext, type BookableAdapter, type NormalizedOffer, type SearchQuery, type SupplierOffer, type TeamPayment } from '@gracelink/core';
import {
  bookingEvent, CheckoutError, finalizeConfirmed, getBooking, isOpenRequest, moveBooking, orderWithSupplier, readPeople, supplierFor, type BookingRow, type StoredPassenger,
} from './booking';
import type { AppContext } from './platform';
import { buildAdapter, getConnector, now } from './repo';
import { shortId } from './security';

const money = (minor: number, currency: string) => `${fromMinor(minor, currency)} ${currency}`;

function mustBeOpen(b: BookingRow) {
  if (!isOpenRequest(b)) throw new CheckoutError('This is not an open booking request (any more). Reload the page.', 409, 'stale');
}

/** The customer pressed "Send booking": staff see which requests should have a WhatsApp message. */
export async function requestSent(app: AppContext, b: BookingRow): Promise<void> {
  if (!isOpenRequest(b)) return;
  const first = await app.db.run('UPDATE bookings SET request_sent_at=? WHERE id=? AND request_sent_at IS NULL', now(), b.id);
  if (first.changes) await bookingEvent(app, b.id, 'customer', 'note', 'Customer opened WhatsApp to send this booking');
}

/** Whether staff can order this request from its supplier here (not when the supplier only takes the customer's own card). */
export async function canOrder(app: AppContext, b: BookingRow): Promise<boolean> {
  if (!isOpenRequest(b)) return false;
  const row = await getConnector(app.db, b.connector_id);
  if (!row?.enabled) return false;
  try { return !(buildAdapter(row, undefined, app.env) as BookableAdapter).hosted; } catch { return false; }
}

const FLIGHT_KEYS = ['airline', 'flight_number', 'depart_at', 'arrive_at', 'stops', 'return_airline', 'return_flight_number', 'return_depart_at', 'return_arrive_at', 'return_stops'] as const;
const same = (a: unknown, b: unknown) => (a ?? '') === (b ?? '');

/** The same flights, or the same hotel, at terms that are not worse than those the customer agreed to. */
function sameTrip(seen: NormalizedOffer, o: NormalizedOffer): boolean {
  if (seen.direct?.refundable === true && o.direct?.refundable === false) return false;
  if (seen.category === 'hotels') return same(seen.hotel_name, o.hotel_name) && (!o.board || same(seen.board, o.board));
  return FLIGHT_KEYS.every((k) => same(seen[k], o[k])) && (!seen.cabin || same(seen.cabin, o.cabin)) && same(seen.baggage, o.baggage);
}

/** Searches the supplier again for the customer's trip and re-checks the cheapest match. */
async function searchAgain(b: BookingRow, adapter: BookableAdapter, ctx: AdapterContext): Promise<SupplierOffer | null> {
  if (!b.search_query) return null;
  const seen = JSON.parse(b.offer) as NormalizedOffer, q = JSON.parse(b.search_query) as SearchQuery;
  const { offers } = adapter.normalize(await adapter.search(q, ctx), q);
  const found = offers.filter((o) => o._supplier && sameTrip(seen, o)).sort((x, y) => x._supplier!.supplier_amount_minor - y._supplier!.supplier_amount_minor);
  for (const o of found.slice(0, 3)) {
    try {
      const so = await adapter.getOffer(o._supplier!.supplier_offer_id, ctx);
      if (sameTrip(seen, so.offer)) return so;
    } catch (e) { if (!(e instanceof SupplierRefusedError)) throw e; }
  }
  return null;
}

export interface RequestPrice { amount_minor: number; currency: string; was_minor: number; expires_at?: string; searched_again: boolean; room?: string; conditions: string[] }

/**
 * What the supplier asks for this request now. Offers run out after a while, so one that is gone is looked for again.
 * The answer is saved on the booking: ordering afterwards pays at most this much.
 */
export async function checkRequestPrice(app: AppContext, b: BookingRow, user: { email: string }): Promise<RequestPrice> {
  mustBeOpen(b);
  let so: SupplierOffer | null = null, searched = false;
  let sup: Awaited<ReturnType<typeof supplierFor>> | undefined;
  try {
    sup = await supplierFor(app, b.connector_id);
    if (sup.adapter.supplier !== b.supplier) throw new CheckoutError('This connection now belongs to another supplier. Book it yourself.', 409, 'supplier');
    try { so = await sup.adapter.getOffer(b.supplier_offer_id, sup.ctx); }
    catch (e) {
      if (!(e instanceof SupplierRefusedError)) throw e;
      searched = true;
      so = await searchAgain(b, sup.adapter, sup.ctx);
    }
  } catch (e) { throw e instanceof CheckoutError ? e : new CheckoutError(`The supplier could not be asked: ${(e as Error).message}`, 409, 'supplier'); }
  finally { sup?.flush(); }
  if (!so) throw new CheckoutError('The supplier does not sell this trip on the same terms any more. Offer the customer another one, or book it yourself.', 409, 'gone');
  if (so.hosted) throw new CheckoutError('This supplier only takes the customer\'s own card. Book it yourself.', 409, 'hosted');
  if (so.test_mode !== !!b.test_mode) throw new CheckoutError(`This request was made with the supplier in ${b.test_mode ? 'test' : 'live'} mode, and it is in ${so.test_mode ? 'test' : 'live'} mode now.`, 409, 'mode');
  if (so.currency !== b.supplier_currency) throw new CheckoutError(`The supplier now asks for ${so.currency} instead of ${b.supplier_currency}. Book it yourself.`, 409, 'currency');
  const people = (await readPeople(app, b).catch(() => null)) as StoredPassenger[] | null;
  if (!people || people.length !== so.passenger_types.length) throw new CheckoutError('The traveller details do not fit the supplier\'s offer. Book it yourself.', 409, 'passengers');
  const was = b.supplier_minor;
  const saved = await app.db.run("UPDATE bookings SET supplier_offer_id=?, supplier_minor=?, markup_minor=?, error=NULL, updated_at=? WHERE id=? AND status='awaiting_payment'",
    so.supplier_offer_id, so.amount_minor, b.sell_minor - so.amount_minor, now(), b.id);
  if (!saved.changes) throw new CheckoutError('Someone else is working on this request. Reload the page.', 409, 'stale');
  await bookingEvent(app, b.id, user.email, 'supplier', `Price checked: ${money(so.amount_minor, so.currency)}${was === so.amount_minor ? ', unchanged' : ` (was ${money(was, so.currency)})`}${searched ? '; the earlier offer had run out, the same trip was found again' : ''}`);
  return {
    amount_minor: so.amount_minor, currency: so.currency, was_minor: was, expires_at: so.expires_at, searched_again: searched, conditions: so.conditions,
    ...(b.category === 'hotels' ? { room: [so.offer.room_name, so.offer.board].filter(Boolean).join(' · ') } : {}),
  };
}

export interface TeamPaid { paid_minor: number; method: TeamPayment }

async function recordPaid(app: AppContext, b: BookingRow, p: TeamPaid, status: 'authorized' | 'captured', by: string) {
  await app.db.run('INSERT INTO payments(id,booking_id,provider,kind,status,amount_minor,currency,reason,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    shortId('pay'), b.id, 'manual', 'charge', status, p.paid_minor, b.currency, p.method, by, now(), now());
}

/** Orders the request from its supplier with the saved travellers. `cost_minor`: the price staff saw, the most that is paid. */
export async function orderRequest(app: AppContext, b: BookingRow, p: TeamPaid & { cost_minor: number }, user: { email: string }): Promise<string> {
  mustBeOpen(b);
  if (!(await canOrder(app, b))) throw new CheckoutError('This request cannot be ordered here. Book it yourself.', 409, 'supplier');
  if (p.cost_minor !== b.supplier_minor) throw new CheckoutError('The supplier price changed since you opened this page. Check the price again.', 409, 'stale');
  if (!(await moveBooking(app, b, 'booking', { sell_minor: p.paid_minor, markup_minor: p.paid_minor - b.supplier_minor, error: null }, user.email, `ordering with the supplier; customer pays ${money(p.paid_minor, b.currency)}`))) throw new CheckoutError('Someone else is working on this request. Reload the page.', 409, 'stale');
  await recordPaid(app, b, p, 'authorized', user.email);
  await orderWithSupplier(app, b, user.email);
  const after = (await getBooking(app, b.id))!;
  if (after.status === 'awaiting_payment') throw new CheckoutError(`Not booked: ${after.error || 'the supplier refused'}`, 409, 'refused');
  return after.status;
}

/** Staff booked it themselves (airline website, GDS, phone): record how, and issue the papers. */
export async function completeRequest(app: AppContext, b: BookingRow, p: TeamPaid & { cost_minor: number; reference: string; tickets: string[] }, user: { email: string }): Promise<void> {
  mustBeOpen(b);
  const tickets = p.tickets.map((number, passenger) => ({ number, passenger })).filter((t) => t.number);
  const done = await moveBooking(app, b, 'confirmed', {
    sell_minor: p.paid_minor, supplier_minor: p.cost_minor, markup_minor: p.paid_minor - p.cost_minor, supplier_ref: p.reference, tickets: JSON.stringify(tickets), confirmed_at: now(), error: null,
  }, user.email, `booked by hand, reference ${p.reference}; customer paid ${money(p.paid_minor, b.currency)}`);
  if (!done) throw new CheckoutError('Someone else is working on this request. Reload the page.', 409, 'stale');
  await recordPaid(app, b, p, 'captured', user.email);
  await finalizeConfirmed(app, b);
}

export async function closeRequest(app: AppContext, b: BookingRow, reason: string, user: { email: string }): Promise<void> {
  mustBeOpen(b);
  if (!(await moveBooking(app, b, 'failed', { error: reason }, user.email, reason))) throw new CheckoutError('Someone else is working on this request. Reload the page.', 409, 'stale');
}

/** Everything the travellers entered, passport numbers in full: staff need it to book by hand. The caller audits it. */
export async function travellerDetails(app: AppContext, b: BookingRow) {
  const people = await readPeople(app, b).catch(() => { throw new CheckoutError('The traveller details were erased', 409, 'erased'); });
  if (!Array.isArray(people)) throw new CheckoutError('This booking is for a tour', 409, 'tour');
  return people.map((p) => ({
    type: p.type, title: p.title, given_name: p.given_name, family_name: p.family_name,
    ...(isGuest(p) ? {} : { gender: p.gender, born_on: p.born_on, nationality: p.nationality ?? null, passport: p.document ? { number: p.document.number, country: p.document.issuing_country, expires_on: p.document.expires_on } : null }),
  }));
}
