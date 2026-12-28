/** Duffel Stays (hotels), against the in-memory stand-in at Duffel's own address. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DuffelStaysAdapter, DUFFEL_STAYS_DEFAULTS, SupplierRefusedError, UnknownOutcomeError, stayTerms, toMinor,
  type AdapterContext, type SearchQuery, type SupplierOrderInput,
} from '@gracelink/core';
import { MemoryCache } from '../src/platform';
import { createBookingMock } from '../dev/mock-booking';

const TEST = 'duffel_test_token', LIVE = 'duffel_live_token';
let mock = createBookingMock({ base: 'https://mock.test', duffelToken: TEST });
let asked: string[] = [];
const PLACES = [
  { type: 'airport', code: 'BHM', name: 'Birmingham-Shuttlesworth', coordinates: { lon: -86.75, lat: 33.56 } },
  { type: 'city', code: 'BHX', name: 'Birmingham', coordinates: { lon: -1.9, lat: 52.48 } },
];
const context = (token = TEST): AdapterContext => ({
  secrets: { access_token: token }, cache: new MemoryCache(), exchanges: [],
  async fetch(req) {
    asked.push(`${req.method} ${req.url.replace('https://api.duffel.com', '')}`);
    if (req.url.startsWith('https://autocomplete.travelpayouts.com/')) return { status: 200, headers: {}, text: JSON.stringify(/Atlantis/.test(req.url) ? [] : PLACES), bytes: 1, ms: 1 } as any;
    if (!req.url.startsWith('https://api.duffel.com/')) throw new Error(`unexpected address ${req.url}`);
    const r = (await mock.handle(new Request(req.url.replace('https://api.duffel.com', 'https://mock.test/duffel'), { method: req.method, headers: req.headers, body: req.body })))!;
    const text = await r.text();
    return { status: r.status, headers: {}, text, bytes: text.length, ms: 1 } as any;
  },
});
const date = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
const query = (over: Partial<SearchQuery> = {}): SearchQuery => ({ category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: date(40), returnDate: date(43), adults: 2, children: 0, infants: 0, rooms: 1, currency: 'GBP', locale: 'en', ...over });
const adapter = new DuffelStaysAdapter('duffel_stays_main', DUFFEL_STAYS_DEFAULTS);
const search = async (q = query(), ctx = context()) => adapter.normalize(await adapter.search(q, ctx)).offers;
const lastSearch = () => mock.state.calls.filter((c) => c.path === '/duffel/stays/search').at(-1)!.body;
const guest = (n = 1) => Array.from({ length: n }, (_, i) => ({ type: 'guest' as const, title: 'mr' as const, given_name: 'Adam', family_name: 'Khan', supplier_passenger_id: String(i + 1) }));
const orderInput = (o: { supplier_offer_id: string; amount_minor: number; currency: string; session_id?: string }, over: Partial<SupplierOrderInput> = {}): SupplierOrderInput =>
  ({ supplier_offer_id: o.supplier_offer_id, amount_minor: o.amount_minor, currency: o.currency, session_id: o.session_id, passengers: [], guests: guest(), contact: { email: 'adam@example.com', phone: '+447000000000' }, reference: 'GLTEST0001', ...over }) as SupplierOrderInput;

beforeEach(() => { mock = createBookingMock({ base: 'https://mock.test', duffelToken: TEST }); asked = []; });
const live = () => { mock = createBookingMock({ base: 'https://mock.test', duffelToken: LIVE }); mock.stays.everywhere = true; return context(LIVE); };

describe('Duffel Stays: search', () => {
  it('shows each hotel once with its price, taxes due at the hotel and photo, cheapest first', async () => {
    const offers = await search();
    expect(offers.map((o) => o.hotel_name)).toEqual(['Duffel Garden Inn', 'Duffel Test Hotel', 'Duffel Harbour Suites']);
    expect(offers[0]).toMatchObject({
      category: 'hotels', price: 183, currency: 'GBP', price_per_night: 61, stars: 3, rating: 7.6, reviews: 212, rooms: 1, guests: 2, check_in: date(40), check_out: date(43),
      image: 'https://assets.duffel.com/img/stays/test-hotel.jpg', pay_at_hotel: [{ amount: 12.5, currency: 'USD' }],
      direct: { supplier: 'duffel_stays', test_mode: true, passenger_types: ['guest'], documents_required: false }, _supplier: { supplier_amount_minor: 18300, supplier_currency: 'GBP' },
    });
  });

  it('looks at Duffel\'s test hotels with a test token, and around the searched city with a live one', async () => {
    await search();
    expect(lastSearch()).toMatchObject({ location: { geographic_coordinates: { latitude: -24.38, longitude: -128.32 }, radius: 2 }, instant_payment: true });
    const ctx = live();
    expect((await search(query(), ctx)).every((o) => o.direct?.test_mode === false)).toBe(true);
    expect(lastSearch().location).toEqual({ geographic_coordinates: { latitude: 25.2048, longitude: 55.2708 }, radius: 10 });
    for (const [q, latitude] of [[{ location: 'مكة المكرمة', destination: undefined }, 21.4225], [{ location: 'Medina, Saudi Arabia', destination: undefined }, 24.4686], [{ location: 'London', destination: 'LON' }, 51.5074]] as const) {
      await search(query(q), ctx);
      expect(lastSearch().location.geographic_coordinates.latitude).toBe(latitude);
    }
    expect(asked.some((a) => a.includes('autocomplete'))).toBe(false);
  });

  it('asks the place service once for other cities, and trusts the code over the name', async () => {
    const ctx = live();
    await search(query({ location: 'Birmingham', destination: 'BHM' }), ctx);
    expect(lastSearch().location.geographic_coordinates).toEqual({ latitude: 33.56, longitude: -86.75 }); // Alabama, not England
    await search(query({ location: 'Birmingham', destination: 'BHM' }), ctx);
    expect(asked.filter((a) => a.includes('autocomplete'))).toHaveLength(1);
    const before = mock.state.calls.length;
    expect(await search(query({ location: 'Atlantis', destination: undefined }), ctx)).toEqual([]);
    expect(mock.state.calls.length).toBe(before); // an unknown place is not searched
  });

  it('sends children with their ages and several rooms only when they hold the same guests', async () => {
    await search(query({ adults: 4, children: 2, childAges: [5, 9], rooms: 2, roomGuests: [{ adults: 2, children: [5] }, { adults: 2, children: [9] }] }));
    expect(lastSearch()).toMatchObject({ rooms: 2, guests: [{ type: 'adult' }, { type: 'adult' }, { type: 'adult' }, { type: 'adult' }, { type: 'child', age: 5 }, { type: 'child', age: 9 }] });
    const ok = (q: Partial<SearchQuery>) => adapter.supports(query(q));
    expect(ok({})).toBe(true);
    expect(ok({ adults: 3, rooms: 2, roomGuests: [{ adults: 2, children: [] }, { adults: 1, children: [] }] })).toBe(false);
    expect(ok({ adults: 3, rooms: 2 })).toBe(false);
    expect(ok({ children: 1 })).toBe(false); // ages missing
    expect(ok({ infants: 1 })).toBe(false);
    expect(ok({ returnDate: date(40) })).toBe(false);
    expect(ok({ departDate: date(340), returnDate: date(342) })).toBe(false); // more than 330 days ahead
    expect(ok({ departDate: date(10), returnDate: date(120) })).toBe(false); // more than 99 nights
    expect(ok({ location: undefined, destination: undefined })).toBe(false);
  });

  it('works when Duffel refuses the "paid in advance" filter, and says when Stays is not switched on', async () => {
    mock.stays.refuse = 'preview';
    expect(await search()).toHaveLength(3);
    expect(lastSearch()).not.toHaveProperty('instant_payment');
    expect((await adapter.healthCheck(context())).ok).toBe(true);
    mock.stays.refuse = 'forbidden';
    await expect(search()).rejects.toThrow(/does not allow this account to use Stays yet.*duffel\.com\/contact-us/);
    const h = await adapter.healthCheck(context());
    expect(h).toMatchObject({ ok: false });
    expect(h.message).toMatch(/contact-us/);
    expect((await adapter.healthCheck(context('duffel_test_wrong'))).message).toMatch(/rejected the access token/);
  });
});

describe('Duffel Stays: rooms, prices and terms', () => {
  it('confirms the cheapest room that is paid in advance from the balance', async () => {
    const [o] = await search();
    const so = await adapter.getOffer(o._supplier!.supplier_offer_id, context());
    // not the cheaper ones: paid at the hotel, by card only, or for club members
    expect(so).toMatchObject({ amount_minor: 18300, currency: 'GBP', refundable: false, room_counts: [{ adults: 2, children: 0 }], passenger_types: ['guest'], first_departure: date(40), last_departure: date(43), test_mode: true });
    expect(so.offer).toMatchObject({ hotel_name: 'Duffel Garden Inn', room_name: 'Standard Room', board: 'Room only' });
    expect(so.session_id).toMatch(/^quo_/);
    expect(so.conditions).toEqual([
      'Non-refundable: no money back if you cancel', 'Pay at the hotel, not included in this price: Local taxes and fees 12.50 USD', 'Check-in from 15:00, check-out before 11:00', 'Parking: Parking is not included.',
    ]);
    expect(so.conditions.join()).not.toContain('For agents only');
  });

  it('keeps to the chosen room later, also when Duffel gave it a new id, and shows a new price', async () => {
    const [o] = await search();
    const first = await adapter.getOffer(o._supplier!.supplier_offer_id, context());
    asked = [];
    const again = await adapter.getOffer(first.supplier_offer_id, context());
    expect(again.supplier_offer_id).toBe(first.supplier_offer_id);
    expect(asked).toEqual(['POST /stays/quotes']); // no second price list needed
    mock.stays.freshIds = true;
    await adapter.getOffer(o._supplier!.supplier_offer_id, context()); // the list is new: the old id is gone
    const renamed = await adapter.getOffer(first.supplier_offer_id, context());
    expect(renamed.supplier_offer_id).not.toBe(first.supplier_offer_id);
    expect(renamed.offer.room_name).toBe('Standard Room');
    expect(renamed.amount_minor).toBe(18300);
    mock.stays.priceBump = 20;
    expect((await adapter.getOffer(o._supplier!.supplier_offer_id, context())).amount_minor).toBe(20300);
  });

  it('refuses rooms that are gone and ids it did not make', async () => {
    const [o] = await search();
    mock.stays.results.clear();
    await expect(adapter.getOffer(o._supplier!.supplier_offer_id, context())).rejects.toThrow(SupplierRefusedError);
    for (const id of ['', 'srr_1/../../air/orders', 'off_abcdef', 'srr_abcdef~rat_x']) await expect(adapter.getOffer(id, context())).rejects.toThrow('Invalid offer id');
  });

  it('reads the cancellation steps', () => {
    const at = Date.parse('2027-01-10T00:00:00Z');
    const steps = [{ refund_amount: '100.00', currency: 'GBP', before: '2027-01-12T00:00:00Z' }, { refund_amount: '40.00', currency: 'GBP', before: '2027-01-14T00:00:00Z' }];
    expect(stayTerms(steps, 10000, 'GBP', at)).toEqual({ charges: [{ at: Date.parse('2027-01-12T00:00:00Z'), minor: 6000 }, { at: Date.parse('2027-01-14T00:00:00Z'), minor: 10000 }], refund: 10000, freeUntil: Date.parse('2027-01-12T00:00:00Z'), nextChange: Date.parse('2027-01-12T00:00:00Z') });
    expect(stayTerms(steps, 10000, 'GBP', Date.parse('2027-01-13T00:00:00Z'))).toMatchObject({ refund: 4000, freeUntil: 0 });
    expect(stayTerms(steps, 10000, 'GBP', Date.parse('2027-01-15T00:00:00Z'))).toMatchObject({ refund: 0, freeUntil: 0 });
    expect(stayTerms([], 10000, 'GBP', at)).toMatchObject({ charges: [], refund: 0, freeUntil: 0 });
    expect(stayTerms([{ refund_amount: '40.00', currency: 'GBP', before: '2027-01-14T00:00:00Z' }], 10000, 'GBP', at)).toMatchObject({ refund: 4000, freeUntil: 0, charges: [{ at: 0, minor: 6000 }, { minor: 10000 }] });
    expect(stayTerms([{ refund_amount: '40.00', currency: 'EUR', before: '2027-01-14T00:00:00Z' }], 10000, 'GBP', at).refund).toBe(0); // another currency is not guessed
  });
});

describe('Duffel Stays: booking', () => {
  const quoted = async () => adapter.getOffer((await search())[0]._supplier!.supplier_offer_id, context());

  it('books from the balance, reads the booking and finds it by our reference', async () => {
    const so = await quoted();
    const order = await adapter.createOrder(orderInput(so), context());
    const sent = mock.state.calls.find((c) => c.method === 'POST' && c.path === '/duffel/stays/bookings')!.body;
    expect(sent).toEqual({ quote_id: so.session_id, guests: [{ given_name: 'Adam', family_name: 'Khan' }], email: 'adam@example.com', phone_number: '+447000000000', metadata: { gracelink_ref: 'GLTEST0001' } });
    expect(order).toMatchObject({ cancelled: false, test_mode: true, amount_minor: 18300, currency: 'GBP', guest_info: 'How to get into your room: Collect the key at the front desk.' });
    expect(order.order_id).toMatch(/^bok_/);
    expect(await adapter.getOrder(order.order_id, context())).toMatchObject({ order_id: order.order_id, booking_reference: order.booking_reference });
    expect((await adapter.findOrder('GLTEST0001', context()))!.order_id).toBe(order.order_id);
    expect(await adapter.findOrder('GLOTHER001', context())).toBeNull();
  });

  it('never books twice: an unclear answer is looked up, and stays unclear when nothing is found', async () => {
    for (const fail of ['timeout_booked', 'later'] as const) {
      const so = await quoted();
      mock.stays.failNext = fail;
      expect((await adapter.createOrder(orderInput(so, { reference: `GL${fail}` }), context())).order_id).toMatch(/^bok_/);
    }
    expect(mock.stays.bookings.size).toBe(2);
    const so = await quoted();
    mock.stays.failNext = 'timeout';
    await expect(adapter.createOrder(orderInput(so, { reference: 'GLUNKNOWN' }), context())).rejects.toThrow(UnknownOutcomeError);
    // the same quote sent again: Duffel says it exists, and it is found
    const first = await adapter.createOrder(orderInput(so, { reference: 'GLTWICE' }), context());
    expect((await adapter.createOrder(orderInput(so, { reference: 'GLTWICE' }), context())).order_id).toBe(first.order_id);
    expect(mock.stays.bookings.size).toBe(3);
  });

  it('says clearly when nothing was booked', async () => {
    for (const fail of ['refused', 'busy'] as const) {
      const so = await quoted();
      mock.stays.failNext = fail;
      await expect(adapter.createOrder(orderInput(so), context())).rejects.toThrow(SupplierRefusedError);
    }
    await expect(adapter.createOrder(orderInput(await quoted(), { session_id: undefined }), context())).rejects.toThrow(SupplierRefusedError);
    expect(mock.stays.bookings.size).toBe(0);
  });

  it('cancels with the refund the terms give, and only the booking it was asked about', async () => {
    const so = await quoted();
    const order = await adapter.createOrder(orderInput(so), context());
    const b = mock.stays.bookings.get(order.order_id);
    expect(await adapter.quoteCancel(order.order_id, context())).toMatchObject({ refund_minor: 0, refund_to: 'balance', estimated: true });
    b.accommodation.rooms[0].rates[0].cancellation_timeline = [{ refund_amount: '183.00', currency: 'GBP', before: new Date(Date.now() + 86400_000).toISOString() }];
    const q = await adapter.quoteCancel(order.order_id, context());
    expect(q).toMatchObject({ refund_minor: toMinor('183.00', 'GBP'), currency: 'GBP', order_id: order.order_id });
    await expect(adapter.confirmCancel(q.quote_id, 'bok_another1', context())).rejects.toThrow('different booking');
    b.accommodation.rooms[0].rates[0].cancellation_timeline[0].before = new Date(Date.now() - 1000).toISOString();
    await expect(adapter.confirmCancel(q.quote_id, order.order_id, context())).rejects.toThrow('refund is now lower');
    expect(b.status).toBe('confirmed');
    b.accommodation.rooms[0].rates[0].cancellation_timeline[0].before = new Date(Date.now() + 86400_000).toISOString();
    expect(await adapter.confirmCancel(q.quote_id, order.order_id, context())).toMatchObject({ refund_minor: 18300 });
    expect(b.status).toBe('cancelled');
    await expect(adapter.quoteCancel(order.order_id, context())).rejects.toThrow('already cancelled');
    expect((await adapter.getOrder(order.order_id, context())).cancelled).toBe(true);
  });

  it('gives a hotel more than two minutes to answer', async () => {
    expect(adapter.bookingTimeoutMs).toBeGreaterThanOrEqual(130_000);
  });
});
