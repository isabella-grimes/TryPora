/** In-memory stand-in for Duffel Stays (tests and local development): field names as in Duffel's documentation and client library. */
const TEST_PLACE = { latitude: -24.38, longitude: -128.32 };
const HOTELS = [
  { name: 'Duffel Test Hotel', rating: 4, score: 8.4, base: 96, street: '1 Test Street' },
  { name: 'Duffel Harbour Suites', rating: 5, score: 9.1, base: 158, street: '22 Test Quay' },
  { name: 'Duffel Garden Inn', rating: 3, score: 7.6, base: 61, street: '8 Test Lane' },
];
type Json = (body: unknown, status?: number) => Response;

export function createStaysMock(x: { json: Json; error: (status: number, code: string, message: string) => Response; id: (prefix: string) => string; currency: string }) {
  const { json, error, id, currency } = x;
  const state = {
    results: new Map<string, any>(), rates: new Map<string, { result: any; room: any; rate: any }>(), quotes: new Map<string, any>(), bookings: new Map<string, any>(),
    /** tests: hotels exist everywhere (as with a live token), not only at Duffel's test place */
    everywhere: false,
    /** tests: 'preview' refuses the instant_payment filter; 'forbidden': the account has no access to Stays */
    refuse: null as null | 'preview' | 'forbidden',
    failNext: null as null | 'timeout' | 'timeout_booked' | 'later' | 'refused' | 'busy',
    /** tests: change what the next quote costs */
    priceBump: 0,
    /** tests: every price list gives the rates new ids */
    freshIds: false,
  };
  const money = (n: number) => n.toFixed(2);

  function hotel(h: (typeof HOTELS)[number], place: { latitude: number; longitude: number }) {
    return {
      id: id('acc'), name: h.name, type: 'hotel', rating: h.rating, review_score: h.score, review_count: 212, description: 'A hotel for tests.', photos: [{ url: 'https://assets.duffel.com/img/stays/test-hotel.jpg' }],
      location: { geographic_coordinates: place, address: { line_one: h.street, city_name: 'Adamstown', postal_code: 'PCRN 1ZZ', region: null, country_code: 'PN' } },
      check_in_information: { check_in_after_time: '15:00', check_in_before_time: null, check_out_before_time: '11:00' }, key_collection: null, amenities: null, rooms: [] as any[], phone_number: null, email: null,
    };
  }

  function rooms(r: any) {
    const nights = Math.round((Date.parse(r.check_out_date) - Date.parse(r.check_in_date)) / 86400_000);
    const total = r.base * nights * r.rooms;
    const until = (days: number) => new Date(Date.parse(r.check_in_date) - days * 86400_000).toISOString();
    const rate = (amount: number, over: object) => ({
      id: id('rat'), name: null, description: 'For agents only.', board_type: 'room_only', payment_type: 'pay_now', available_payment_methods: [['balance']], cancellation_timeline: [] as any[],
      conditions: [{ title: 'Parking', description: 'Parking is <b>not</b> included.' }], total_amount: money(amount), total_currency: currency, base_amount: money(amount), base_currency: currency, tax_amount: '0.00', tax_currency: currency,
      due_at_accommodation_amount: '12.50', due_at_accommodation_currency: 'USD', quantity_available: 5, expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), loyalty_programme_required: false, supported_loyalty_programme: null, source: 'duffel_hotel_group', ...over,
    });
    return [
      { name: 'Standard Room', beds: [{ type: 'double', count: 1 }], photos: [], rates: [
        rate(total, {}),
        rate(total * 1.1, { board_type: 'breakfast', cancellation_timeline: [{ refund_amount: money(total * 1.1), currency, before: until(3) }, { refund_amount: money(total * 0.55), currency, before: until(1) }] }),
        // cheaper, but GraceLink cannot sell these: paid at the hotel, by card only, or for club members
        rate(total * 0.8, { payment_type: 'guarantee' }), rate(total * 0.85, { available_payment_methods: ['card'] }), rate(total * 0.9, { loyalty_programme_required: true }),
      ] },
      { name: 'Family Room', beds: [{ type: 'double', count: 2 }], photos: [], rates: [rate(total * 1.6, { board_type: 'half_board' })] },
    ];
  }

  async function handle(method: string, path: string, url: URL, body: any): Promise<Response> {
    if (state.refuse === 'forbidden') return error(403, 'insufficient_permissions', 'Stays is not enabled for this organisation');
    if (method === 'POST' && path === '/stays/search') {
      const g = body?.location?.geographic_coordinates;
      if (state.refuse === 'preview' && 'instant_payment' in body) return error(422, 'unsupported_parameter', 'instant_payment is not available');
      if (!g || !body.location.radius || !body.check_in_date || !body.check_out_date || !Array.isArray(body.guests) || !body.rooms) return error(422, 'validation_required', 'location, dates, guests and rooms are required');
      if (body.guests.some((p: any) => p.type !== 'adult' && !(p.type === 'child' && Number.isInteger(p.age)))) return error(422, 'validation_required', 'guests are not valid');
      const near = Math.abs(g.latitude - TEST_PLACE.latitude) < 0.1 && Math.abs(g.longitude - TEST_PLACE.longitude) < 0.1;
      const results = (near || state.everywhere ? HOTELS : []).map((h) => {
        const nights = Math.round((Date.parse(body.check_out_date) - Date.parse(body.check_in_date)) / 86400_000);
        const r = { id: id('srr'), accommodation: hotel(h, g), check_in_date: body.check_in_date, check_out_date: body.check_out_date, rooms: body.rooms, guests: body.guests, base: h.base,
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), cheapest_rate_total_amount: money(h.base * nights * body.rooms), cheapest_rate_currency: currency,
          cheapest_rate_due_at_accommodation_amount: '12.50', cheapest_rate_due_at_accommodation_currency: 'USD', cheapest_rate_public_amount: null };
        state.results.set(r.id, r);
        return r;
      });
      return json({ data: { results, created_at: new Date().toISOString() } });
    }
    let m = path.match(/^\/stays\/search_results\/(srr_[a-z0-9]+)\/actions\/fetch_all_rates$/);
    if (method === 'POST' && m) {
      const r = state.results.get(m[1]);
      if (!r) return error(422, 'result_no_longer_available', 'Please perform a new search');
      if (!r.accommodation.rooms.length || state.freshIds) {
        for (const [k, v] of state.rates) if (v.result === r) state.rates.delete(k);
        r.accommodation.rooms = rooms(r);
        for (const room of r.accommodation.rooms) for (const rate of room.rates) state.rates.set(rate.id, { result: r, room, rate });
      }
      return json({ data: r });
    }
    if (method === 'POST' && path === '/stays/quotes') {
      const k = state.rates.get(body?.rate_id);
      if (!k) return error(422, 'rate_unavailable', 'This rate is no longer available');
      if (state.priceBump) { k.rate.total_amount = money(Number(k.rate.total_amount) + state.priceBump); state.priceBump = 0; }
      const { result: r, room, rate } = k;
      const q = {
        id: id('quo'), total_amount: rate.total_amount, total_currency: rate.total_currency, due_at_accommodation_amount: rate.due_at_accommodation_amount, due_at_accommodation_currency: rate.due_at_accommodation_currency, deposit_amount: null, deposit_currency: currency,
        check_in_date: r.check_in_date, check_out_date: r.check_out_date, rooms: r.rooms, guests: r.guests, accommodation: { ...r.accommodation, rooms: [{ ...room, rates: [rate] }] }, supported_loyalty_programme: null,
      };
      state.quotes.set(q.id, q);
      return json({ data: q });
    }
    if (method === 'POST' && path === '/stays/bookings') {
      const fail = state.failNext; state.failNext = null;
      if (fail === 'timeout') return new Response('upstream timeout', { status: 504 });
      if (fail === 'busy') return error(429, 'rate_limit_exceeded', 'Too many requests');
      if (fail === 'refused') return error(422, 'rate_unavailable', 'This rate is no longer available');
      const q = state.quotes.get(body?.quote_id);
      if (!q) return error(422, 'rate_unavailable', 'This rate is no longer available');
      if (q.booked) return error(422, 'booking_exists_for_specified_quote', 'A booking exists for this quote');
      if (!body.guests?.length || body.guests.some((g: any) => !g.given_name || !g.family_name) || !/@/.test(body.email ?? '') || !/^\+\d{8,15}$/.test(body.phone_number ?? '') || body.payment) return error(422, 'validation_required', 'guests, email and phone_number are required');
      q.booked = true;
      const b = {
        id: id('bok'), reference: Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, 'X'), status: 'confirmed', confirmed_at: new Date().toISOString(), cancelled_at: null, rooms: q.rooms, check_in_date: q.check_in_date, check_out_date: q.check_out_date,
        guests: body.guests, email: body.email, phone_number: body.phone_number, metadata: body.metadata ?? {}, accommodation: { ...q.accommodation, key_collection: { instructions: 'Collect the key at the front desk.' } },
      };
      state.bookings.set(b.id, b);
      if (fail === 'timeout_booked') return new Response('upstream timeout', { status: 504 });
      if (fail === 'later') return json({ data: { message: 'The booking exists; its details are not available yet' } });
      return json({ data: b }, 201);
    }
    if (method === 'GET' && path === '/stays/bookings') {
      const all = [...state.bookings.values()].reverse(), from = Number(url.searchParams.get('after')) || 0, n = Number(url.searchParams.get('limit')) || 50;
      return json({ data: all.slice(from, from + n), meta: { after: from + n < all.length ? String(from + n) : null, before: null, limit: n } });
    }
    m = path.match(/^\/stays\/bookings\/(bok_[a-z0-9]+)(\/actions\/cancel)?$/);
    const b = m && state.bookings.get(m[1]);
    if (m && !b) return error(404, 'not_found', 'Booking not found');
    if (m && method === 'GET' && !m[2]) return json({ data: b });
    if (m && method === 'POST' && m[2]) {
      if (b.cancelled_at) return error(422, 'already_cancelled', 'This booking is already cancelled');
      Object.assign(b, { status: 'cancelled', cancelled_at: new Date().toISOString() });
      return json({ data: b });
    }
    return error(404, 'not_found', `No mock for ${method} ${path}`);
  }
  return { handle, state };
}
