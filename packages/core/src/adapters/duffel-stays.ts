/**
 * Duffel Stays built-in adapter: live hotel search and direct booking, paid from GraceLink's Duffel balance.
 *
 * Endpoints and fields follow Duffel's public documentation and its official client library (@duffel/api):
 *   - search:     POST /stays/search  (around a point on the map; one result per hotel with its cheapest price)
 *   - rooms:      POST /stays/search_results/{id}/actions/fetch_all_rates
 *   - re-price:   POST /stays/quotes  { rate_id }
 *   - book:       POST /stays/bookings  { quote_id, guests, email, phone_number }  (no `payment` = from the balance)
 *   - booking:    GET  /stays/bookings/{id}, GET /stays/bookings
 *   - cancel:     POST /stays/bookings/{id}/actions/cancel
 * Duffel gives Stays on request (https://duffel.com/contact-us). With a "duffel_test_" token only Duffel's test hotels
 * exist, at one place in the Pacific, so every search looks there.
 * Personal data (names, email, phone) is sent only in the booking request and never logged.
 */
import type { AdapterContext, HealthResult, NormalizeResult, ProviderAdapter, RawResult } from '../adapter';
import { offerId } from '../adapter';
import { exponent, toMinor } from '../booking/money';
import {
  SupplierRefusedError, UnknownOutcomeError,
  type BookingSupplier, type CancelQuote, type SupplierOffer, type SupplierOrder, type SupplierOrderInput,
} from '../booking/supplier';
import { pointOfCity, pointOfCode, type Point } from '../city-coordinates';
import { HttpError, type SafeResponse } from '../http';
import type { NormalizedOffer, SearchQuery } from '../schema';
import { DUFFEL_API, DuffelBase } from './duffel';
import { cancellationText, plainText } from './liteapi';

export interface DuffelStaysConfig {
  /** admin-facing connector name */
  name: string;
  /** seller name customers see on the result */
  sellerName: string;
  /** hotels this far from the city centre are found (km); a larger radius is slower */
  radiusKm: number;
  /** hotels shown per search, cheapest first */
  hotelLimit: number;
  timeoutMs: number;
  cacheSeconds: number;
  priority: number;
  rateLimit: { requests: number; perSeconds: number };
}

export const DUFFEL_STAYS_DEFAULTS: DuffelStaysConfig = {
  name: 'Duffel Stays',
  sellerName: 'GraceLink Travel',
  radiusKm: 10,
  hotelLimit: 60,
  timeoutMs: 15000,
  cacheSeconds: 300,
  priority: 68,
  rateLimit: { requests: 60, perSeconds: 60 },
};

/** Where Duffel keeps its test hotels (only with a test token). */
export const DUFFEL_TEST_HOTELS = { geographic_coordinates: { latitude: -24.38, longitude: -128.32 }, radius: 2 };
const MAX_DAYS_AHEAD = 330, MAX_NIGHTS = 99;
const BOARD: Record<string, string> = { room_only: 'Room only', breakfast: 'Breakfast included', half_board: 'Half board', full_board: 'Full board', all_inclusive: 'All inclusive' };
/** a search result, then (once a room is chosen) its rate and a mark to recognise the same room again */
const OFFER_ID = /^(srr_[A-Za-z0-9]{4,60})(?:~(rat_[A-Za-z0-9]{4,60})~([a-z0-9]{4,20}))?$/;
const BOOKING_ID = /^bok_[A-Za-z0-9]{4,60}$/;
const QUOTE_ID = /^quo_[A-Za-z0-9]{4,60}$/;

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const day = (s: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(s)) ? String(s).slice(0, 10) : '');
const cur = (s: unknown) => { const c = String(s ?? '').toUpperCase(); return /^[A-Z]{3}$/.test(c) ? c : ''; };
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
function money(amount: unknown, currency: string): number | null {
  if (amount == null || !currency || !/^\d+(\.\d+)?$/.test(String(amount))) return null;
  try { return toMinor(String(amount), currency); } catch { return null; }
}

interface Terms {
  /** from `at` on, cancelling costs `minor` */
  charges: { at: number; minor: number }[];
  /** what comes back when cancelling now */
  refund: number;
  /** cancelling is free until then (ms); 0 = not free (any more) */
  freeUntil: number;
  /** the next moment the refund gets smaller (ms) */
  nextChange?: number;
}

/** Duffel's cancellation_timeline: what is refunded when cancelling before each moment. Nothing after the last one. */
export function stayTerms(timeline: unknown, totalMinor: number, currency: string, at = Date.now()): Terms {
  const steps = list(timeline).map((x) => ({ before: Date.parse(x?.before), refund: cur(x?.currency) === currency ? money(x?.refund_amount, currency) : null }))
    .filter((x): x is { before: number; refund: number } => Number.isFinite(x.before) && x.refund != null).sort((a, b) => a.before - b.before);
  const charges: Terms['charges'] = [];
  steps.forEach((s, i) => {
    if (i === 0 && s.refund < totalMinor) charges.push({ at: 0, minor: totalMinor - s.refund });
    charges.push({ at: s.before, minor: Math.max(0, totalMinor - (steps[i + 1]?.refund ?? 0)) });
  });
  const next = steps.find((s) => s.before > at);
  return {
    charges: charges.filter((c) => c.minor > 0), refund: Math.min(totalMinor, next?.refund ?? 0), nextChange: next?.before,
    freeUntil: steps.filter((s) => s.before > at && s.refund >= totalMinor).pop()?.before ?? 0,
  };
}

interface Choice { room: any; rate: any; minor: number; currency: string; terms: Terms }

export class DuffelStaysAdapter extends DuffelBase implements ProviderAdapter, BookingSupplier {
  readonly category = 'hotels' as const;
  readonly supplier = 'duffel_stays';
  /** Duffel asks to wait at least two minutes for a hotel to answer a booking */
  readonly bookingTimeoutMs = 135_000;

  constructor(id: string, readonly cfg: DuffelStaysConfig, apiBase = DUFFEL_API) { super(id, cfg, apiBase); }

  supports(q: SearchQuery): boolean {
    if (q.category !== 'hotels' || !q.departDate || !q.returnDate || q.returnDate <= q.departDate || q.adults < 1 || q.infants) return false;
    if (!(q.location || q.destination)?.trim()) return false;
    const nights = (Date.parse(q.returnDate) - Date.parse(q.departDate)) / 86400_000;
    if (nights > MAX_NIGHTS || Date.parse(q.departDate) > Date.now() + MAX_DAYS_AHEAD * 86400_000) return false;
    const rooms = q.roomGuests;
    // never search without the children's ages
    if (q.children && rooms?.reduce((n, r) => n + r.children.length, 0) !== q.children) return false;
    // Duffel takes one guest list for all rooms, so rooms with different guests cannot be asked for
    if (rooms && rooms.length > 1) return rooms.every((r) => r.adults === rooms[0].adults && r.children.length === rooms[0].children.length);
    return rooms ? true : q.adults % (q.rooms ?? 1) === 0;
  }

  protected async call(ctx: AdapterContext, method: 'GET' | 'POST', path: string, label: string, body?: unknown): Promise<any> {
    try { return await super.call(ctx, method, path, label, body); }
    catch (e) {
      if (!(e instanceof HttpError) || e.status !== 403) throw e;
      throw new HttpError(`Duffel does not allow this account to use Stays yet (${e.response ? this.errorOf(e.response).message : 'HTTP 403'}). Ask Duffel for access to Duffel Stays: https://duffel.com/contact-us`, 403, e.response);
    }
  }

  async healthCheck(ctx: AdapterContext): Promise<HealthResult> {
    const t = Date.now();
    try {
      await this.call(ctx, 'GET', '/stays/bookings?limit=1', 'health');
      return { ok: true, ms: Date.now() - t, message: this.isSandbox(ctx) ? 'Connected (test mode: Duffel\'s test hotels only, bookings are not real)' : 'Connected (live mode)' };
    } catch (e) { return { ok: false, ms: Date.now() - t, message: (e as Error).message }; }
  }

  // ---------------- search ----------------

  /** The searched city as a point on the map: a list of common cities first, then the airport and city service the search box uses. */
  private async place(q: SearchQuery, ctx: AdapterContext): Promise<Point | null> {
    const code = /^[A-Z]{3}$/.test(q.destination ?? '') ? q.destination! : '';
    const text = plainText(q.location || (code ? '' : q.destination), 80);
    const known = code ? pointOfCode(code) : pointOfCity(text);
    if (known) return known;
    const term = text.split(/[,،(]/)[0].trim() || code;
    if (term.length < 2) return null;
    const key = `point:${code}:${term.toLowerCase()}`;
    const cached = await ctx.cache.get(key).catch(() => null);
    if (cached) return JSON.parse(cached);
    const u = new URL('https://autocomplete.travelpayouts.com/places2');
    u.searchParams.set('term', term);
    u.searchParams.set('locale', 'en');
    for (const t of ['city', 'airport']) u.searchParams.append('types[]', t);
    const res = await ctx.fetch({ url: u.toString(), method: 'GET', headers: { accept: 'application/json' } }, 'place');
    if (res.status >= 400) throw new HttpError(`The place service answered HTTP ${res.status}`, res.status, res);
    const hits = list(JSON.parse(res.text));
    const hit = code ? hits.find((p) => p?.code === code) : hits.find((p) => p?.type === 'city') ?? hits[0];
    const latitude = num(hit?.coordinates?.lat), longitude = num(hit?.coordinates?.lon);
    // text the place service does not know: a city name after all
    const found = latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : code ? pointOfCity(text) : null;
    await ctx.cache.put(key, JSON.stringify(found), found ? 30 * 86400 : 3600).catch(() => {});
    return found;
  }

  async search(q: SearchQuery, ctx: AdapterContext): Promise<RawResult> {
    const test = this.isSandbox(ctx);
    const at = test ? null : await this.place(q, ctx);
    if (!test && !at) return { payloads: [] };
    const ages = q.roomGuests?.flatMap((r) => r.children) ?? q.childAges ?? [];
    const body = {
      location: at ? { geographic_coordinates: at, radius: this.cfg.radiusKm } : DUFFEL_TEST_HOTELS,
      check_in_date: q.departDate, check_out_date: q.returnDate, rooms: q.roomGuests?.length ?? q.rooms ?? 1,
      guests: [...Array.from({ length: q.adults }, () => ({ type: 'adult' })), ...ages.map((age) => ({ type: 'child', age }))],
    };
    let j: any;
    // only rooms paid in advance can be sold here; Duffel calls this filter a preview, so search without it if it is refused
    try { j = await this.call(ctx, 'POST', '/stays/search', 'hotel_search', { ...body, instant_payment: true }); }
    catch (e) {
      if (!(e instanceof HttpError) || (e.status !== 400 && e.status !== 422)) throw e;
      j = await this.call(ctx, 'POST', '/stays/search', 'hotel_search', body);
    }
    return { payloads: [{ results: list(j?.data?.results), test }] };
  }

  normalize(raw: RawResult): NormalizeResult {
    const offers: NormalizedOffer[] = [];
    const warnings: string[] = [];
    for (const p of raw.payloads as { results: any[]; test: boolean }[]) {
      for (const r of p.results) {
        try {
          if (r?.expires_at && Date.parse(r.expires_at) <= Date.now()) continue;
          const currency = cur(r?.cheapest_rate_currency), minor = money(r?.cheapest_rate_total_amount, currency);
          const n = minor && OFFER_ID.test(String(r.id)) ? this.toOffer(r, String(r.id), { minor, currency, due: [r.cheapest_rate_due_at_accommodation_amount, r.cheapest_rate_due_at_accommodation_currency], test: p.test }) : null;
          if (n?.hotel_name) offers.push(n);
        } catch (e) { warnings.push((e as Error).message); }
      }
    }
    offers.sort((a, b) => a.price - b.price);
    return { offers: offers.slice(0, this.cfg.hotelLimit), warnings };
  }

  /** A hotel (search result or quote) as an offer; `choice`: the room picked for it. */
  private toOffer(r: any, id: string, x: { minor: number; currency: string; due: [unknown, unknown]; test: boolean; choice?: Choice }): NormalizedOffer | null {
    const h = r.accommodation;
    const checkin = day(r.check_in_date), checkout = day(r.check_out_date);
    if (!h || !checkin || !checkout) return null;
    const rooms = Math.max(1, Math.min(9, Number(r.rooms) || 1));
    const nights = Math.max(1, Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86400_000));
    const price = x.minor / 10 ** exponent(x.currency);
    const address = h.location?.address, geo = h.location?.geographic_coordinates;
    const dueCurrency = cur(x.due[1]), due = money(x.due[0], dueCurrency);
    const image = list(h.photos).map((p) => String(p?.url ?? '')).find((u) => /^https:\/\//.test(u));
    const free = x.choice?.terms.freeUntil;
    return {
      id: offerId(this.id, [String(r.id)]), category: 'hotels', provider_id: this.id, provider_name: this.cfg.sellerName, price, currency: x.currency,
      hotel_name: h.name ? plainText(h.name, 160) : undefined, stars: num(h.rating), city: address?.city_name ? plainText(address.city_name, 80) : undefined,
      address: plainText([address?.line_one, address?.city_name, address?.postal_code].filter(Boolean).join(', '), 200) || undefined,
      lat: num(geo?.latitude), lng: num(geo?.longitude), rating: num(h.review_score) || undefined, reviews: num(h.review_count), image,
      check_in: checkin, check_out: checkout, price_per_night: Number((price / nights).toFixed(2)), rooms, guests: list(r.guests).length || undefined,
      ...(x.choice ? { room_name: plainText(x.choice.room?.name, 120) || undefined, board: BOARD[x.choice.rate.board_type] } : {}),
      ...(due ? { pay_at_hotel: [{ description: 'Local taxes and fees', amount: due / 10 ** exponent(dueCurrency), currency: dueCurrency }] } : {}),
      direct: {
        supplier: this.supplier, documents_required: false, passenger_types: Array.from({ length: rooms }, () => 'guest'), test_mode: x.test,
        ...(x.choice ? { refundable: !!free } : {}), ...(free ? { free_cancel_until: new Date(free).toISOString() } : {}),
      },
      _supplier: {
        connector_id: this.id, supplier_offer_id: id, supplier_amount_minor: x.minor, supplier_currency: x.currency,
        supplier_passenger_ids: Array.from({ length: rooms }, (_, i) => String(i + 1)), markup_minor: 0,
      },
    };
  }

  // ---------------- rooms and prices ----------------

  /** Rooms GraceLink can sell: paid in full now from the Duffel balance, no hotel club card needed. Cheapest first. */
  private choices(accommodation: any, rooms: number): Choice[] {
    const out: Choice[] = [];
    for (const room of list(accommodation?.rooms)) {
      for (const rate of list(room?.rates)) {
        const currency = cur(rate?.total_currency), minor = money(rate?.total_amount, currency);
        const methods = list(rate?.available_payment_methods).flat();
        if (!minor || !/^rat_[A-Za-z0-9]{4,60}$/.test(String(rate.id)) || rate.payment_type !== 'pay_now' || (methods.length && !methods.includes('balance'))) continue;
        if (rate.loyalty_programme_required || (typeof rate.quantity_available === 'number' && rate.quantity_available < rooms)) continue;
        if (rate.expires_at && Date.parse(rate.expires_at) <= Date.now()) continue;
        out.push({ room, rate, minor, currency, terms: stayTerms(rate.cancellation_timeline, minor, currency) });
      }
    }
    // always the same order, so that the price check and the booking pick the same room
    const key = (c: Choice) => `${c.room?.name ?? ''}|${c.rate.board_type ?? ''}|${c.rate.id}`;
    return out.sort((a, b) => a.minor - b.minor || b.terms.refund - a.terms.refund || (key(a) < key(b) ? -1 : 1));
  }

  /** The same room on the same terms, although Duffel may give it another id later. */
  private mark(c: Choice): string {
    return offerId('room', [c.room?.name, c.rate.board_type, c.terms.freeUntil ? 'free' : c.terms.refund ? 'part' : 'none']);
  }

  private async quote(rateId: string, ctx: AdapterContext): Promise<any | null> {
    try {
      const q = (await this.call(ctx, 'POST', '/stays/quotes', 'hotel_quote', { rate_id: rateId }))?.data;
      return q && QUOTE_ID.test(String(q.id)) ? q : null;
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 410 || e.status === 422)) return null;
      throw e;
    }
  }

  /** Confirms the room, its price and its terms. Nothing is booked or charged. */
  async getOffer(supplierOfferId: string, ctx: AdapterContext): Promise<SupplierOffer> {
    const [, result, rateId, mark] = OFFER_ID.exec(supplierOfferId) ?? [];
    if (!result) throw new SupplierRefusedError('Invalid offer id');
    const gone = () => new SupplierRefusedError('This room is no longer available. Please search again.', 'offer_no_longer_available');
    let quote = rateId ? await this.quote(rateId, ctx) : null;
    let choice = quote ? this.choices(quote.accommodation, 1).find((c) => c.rate.id === rateId) : undefined;
    if (!choice) {
      let r: any;
      try { r = (await this.call(ctx, 'POST', `/stays/search_results/${result}/actions/fetch_all_rates`, 'hotel_rates'))?.data; }
      catch (e) {
        if (e instanceof HttpError && (e.status === 404 || e.status === 410 || e.status === 422)) throw gone();
        throw e;
      }
      const all = this.choices(r?.accommodation, Number(r?.rooms) || 1);
      choice = rateId ? all.find((c) => c.rate.id === rateId) ?? all.find((c) => this.mark(c) === mark) : all[0];
      if (!choice) throw gone();
      if (!quote || choice.rate.id !== rateId) quote = await this.quote(choice.rate.id, ctx);
    }
    const currency = cur(quote?.total_currency), minor = money(quote?.total_amount, currency);
    if (!quote || !minor) throw gone();
    choice.terms = stayTerms(choice.rate.cancellation_timeline, minor, currency);
    const id = `${result}~${choice.rate.id}~${this.mark(choice)}`;
    const n = this.toOffer({ ...quote, id: result }, id, { minor, currency, due: [quote.due_at_accommodation_amount, quote.due_at_accommodation_currency], test: this.isSandbox(ctx), choice });
    if (!n?._supplier || !n.direct || !n.check_in || !n.check_out) throw gone();
    const guests = list(quote.guests), rooms = n.rooms!;
    const adults = guests.filter((g) => g?.type !== 'child').length, children = guests.length - adults;
    if (adults % rooms || children % rooms) throw gone(); // only rooms with the same guests are searched
    const times = quote.accommodation?.check_in_information;
    const clock = (s: unknown) => (/^\d{2}:\d{2}/.test(String(s)) ? String(s).slice(0, 5) : '');
    const hours = [clock(times?.check_in_after_time) && `Check-in from ${clock(times.check_in_after_time)}`, clock(times?.check_out_before_time) && `check-out before ${clock(times.check_out_before_time)}`].filter(Boolean).join(', ');
    const notes = list(choice.rate.conditions).map((c) => plainText([c?.title, c?.description].filter(Boolean).join(': '), 600)).filter(Boolean);
    return {
      supplier_offer_id: id, amount_minor: minor, currency, session_id: String(quote.id), expires_at: choice.rate.expires_at ?? undefined,
      room_counts: Array.from({ length: rooms }, () => ({ adults: adults / rooms, children: children / rooms })),
      passenger_ids: n._supplier.supplier_passenger_ids, passenger_types: n.direct.passenger_types, documents_required: false, refundable: n.direct.refundable,
      conditions: [
        ...cancellationText(choice.terms.charges, !choice.terms.freeUntil, minor),
        ...(n.pay_at_hotel ?? []).map((t) => `Pay at the hotel, not included in this price: ${t.description} ${t.amount.toFixed(2)} ${t.currency}`),
        ...(hours ? [hours[0].toUpperCase() + hours.slice(1)] : []), ...[...new Set(notes)].slice(0, 10),
      ],
      first_departure: n.check_in, last_departure: n.check_out, test_mode: n.direct.test_mode, offer: n,
    };
  }

  // ---------------- booking ----------------

  async createOrder(input: SupplierOrderInput, ctx: AdapterContext): Promise<SupplierOrder> {
    const guests = input.guests ?? [];
    if (!input.session_id || !QUOTE_ID.test(input.session_id) || !guests.length) throw new SupplierRefusedError('The room was not confirmed by Duffel', 'quote');
    const body = {
      quote_id: input.session_id, guests: guests.map((g) => ({ given_name: g.given_name, family_name: g.family_name })),
      email: input.contact.email, phone_number: input.contact.phone, metadata: { gracelink_ref: input.reference },
    };
    /** No clear answer: look for the booking by GraceLink's reference before calling it unknown. Never send it again. */
    const settle = async (why: string): Promise<SupplierOrder> => {
      let found: SupplierOrder | null = null;
      try { found = await this.findOrder(input.reference, ctx); } catch { /* still unknown */ }
      if (found && !found.cancelled) return found;
      throw new UnknownOutcomeError(why);
    };
    let res: SafeResponse;
    try { res = await ctx.fetch({ url: `${this.apiBase}/stays/bookings`, method: 'POST', headers: this.headers(ctx, true), body: JSON.stringify({ data: body }) }, 'hotel_book'); }
    catch (e) { return settle(`Duffel Stays booking did not complete: ${(e as Error).message}`); }
    if (res.status === 429) throw new SupplierRefusedError('The hotel system is busy. Please try again in a minute.', 'rate_limited');
    if (res.status === 401 || res.status === 403) throw new SupplierRefusedError(`Duffel rejected the access token (HTTP ${res.status})`, 'auth');
    if (res.status >= 400) {
      const e = this.errorOf(res);
      if (res.status >= 500 || /^booking_(already|exists)/.test(e.code ?? '')) return settle(`Duffel answered HTTP ${res.status} to the hotel booking: ${e.message}`);
      throw new SupplierRefusedError(e.message, e.code);
    }
    let b: any;
    try { b = JSON.parse(res.text)?.data; } catch { /* below */ }
    if (!BOOKING_ID.test(String(b?.id))) return settle(`Duffel made the hotel booking but its details are not ready (HTTP ${res.status})`);
    const order = this.toOrder(b, ctx);
    if (order.cancelled) throw new SupplierRefusedError('The hotel did not confirm this booking', 'cancelled');
    return order;
  }

  private toOrder(b: any, ctx: AdapterContext): SupplierOrder {
    const rate = this.bookedRate(b);
    const key = plainText(b.accommodation?.key_collection?.instructions ?? b.key_collection?.instructions, 1000);
    return {
      order_id: String(b.id), booking_reference: plainText(b.reference || b.id, 60), tickets: [],
      amount_minor: rate?.minor ?? 0, currency: rate?.currency ?? '', cancelled: b.status === 'cancelled' || !!b.cancelled_at, test_mode: this.isSandbox(ctx),
      ...(key ? { guest_info: `How to get into your room: ${key}` } : {}),
    };
  }

  /** The room and price kept with a booking, when Duffel repeats them there. */
  private bookedRate(b: any): { minor: number; currency: string; timeline: unknown } | null {
    const rate = list(b?.accommodation?.rooms).flatMap((r) => list(r?.rates))[0];
    const currency = cur(rate?.total_currency), minor = money(rate?.total_amount, currency);
    return minor ? { minor, currency, timeline: rate.cancellation_timeline } : null;
  }

  private async read(orderId: string, ctx: AdapterContext): Promise<any> {
    if (!BOOKING_ID.test(orderId)) throw new SupplierRefusedError('Invalid order id');
    const b = (await this.call(ctx, 'GET', `/stays/bookings/${orderId}`, 'hotel_get'))?.data;
    if (b?.id !== orderId) throw new HttpError('Duffel does not know this hotel booking');
    return b;
  }

  async getOrder(orderId: string, ctx: AdapterContext): Promise<SupplierOrder> { return this.toOrder(await this.read(orderId, ctx), ctx); }

  async findOrder(reference: string, ctx: AdapterContext): Promise<SupplierOrder | null> {
    let after = '', hit: any;
    for (let page = 0; page < 8; page++) {
      const j = await this.call(ctx, 'GET', `/stays/bookings?limit=50${after ? `&after=${encodeURIComponent(after)}` : ''}`, 'hotel_find');
      const same = list(j?.data).filter((b) => b?.metadata?.gracelink_ref === reference && BOOKING_ID.test(String(b.id)));
      const live = same.find((b) => b.status !== 'cancelled' && !b.cancelled_at);
      if (live) return this.toOrder(live, ctx);
      hit ??= same[0];
      after = String(j?.meta?.after ?? '');
      if (!after) return hit ? this.toOrder(hit, ctx) : null;
    }
    if (hit) return this.toOrder(hit, ctx);
    throw new HttpError(`No booking with reference ${reference} among the latest 400 at Duffel. Check the Duffel dashboard.`);
  }

  /** Duffel has no cancellation quote for hotels: the refund follows from the timeline kept with the booking. */
  async quoteCancel(orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const b = await this.read(orderId, ctx);
    if (b.status === 'cancelled' || b.cancelled_at) throw new SupplierRefusedError('This booking is already cancelled', 'already_cancelled');
    const rate = this.bookedRate(b);
    if (!rate) throw new SupplierRefusedError('Duffel sent no cancellation terms with this booking. Cancel it in the Duffel dashboard.', 'no_terms');
    const t = stayTerms(rate.timeline, rate.minor, rate.currency);
    return {
      quote_id: `${orderId}.${t.refund}`, order_id: orderId, refund_minor: t.refund, currency: rate.currency, refund_to: 'balance', estimated: true,
      ...(t.nextChange ? { expires_at: new Date(t.nextChange).toISOString() } : {}),
    };
  }

  async confirmCancel(quoteId: string, orderId: string, ctx: AdapterContext): Promise<CancelQuote> {
    const [, booking, refund] = /^(bok_[A-Za-z0-9]{4,60})\.(\d{1,12})$/.exec(quoteId) ?? [];
    if (!booking || booking !== orderId) throw new SupplierRefusedError('This cancellation quote is for a different booking', 'quote_order_mismatch');
    const q = await this.quoteCancel(orderId, ctx);
    if (q.refund_minor < Number(refund)) throw new SupplierRefusedError('The refund is now lower than in this quote. Get a new cancellation quote.', 'quote_changed');
    let res: SafeResponse;
    try { res = await ctx.fetch({ url: `${this.apiBase}/stays/bookings/${orderId}/actions/cancel`, method: 'POST', headers: this.headers(ctx, false) }, 'hotel_cancel'); }
    catch (e) { throw new UnknownOutcomeError(`Duffel hotel cancellation did not complete: ${(e as Error).message}`); }
    if (res.status >= 500) throw new UnknownOutcomeError(`Duffel answered HTTP ${res.status} to the cancellation`);
    if (res.status >= 400) { const e = this.errorOf(res); throw new SupplierRefusedError(e.message, e.code); }
    let b: any;
    try { b = JSON.parse(res.text)?.data; } catch { /* not confirmed */ }
    return b?.status === 'cancelled' || b?.cancelled_at ? q : { ...q, pending: true };
  }
}
