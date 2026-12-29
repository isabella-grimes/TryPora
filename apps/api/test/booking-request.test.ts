/**
 * "Send booking": the customer books without paying, the booking is saved with the travellers and their passport
 * pictures, WhatsApp opens with its reference, and the team completes it in the admin panel. Duffel flights and hotels
 * are answered by the in-memory stand-in at Duffel's own address.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { bookingHousekeeping } from '../src/booking';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { setPrivateSetting } from '../src/repo';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';
import { holdClock } from './clock';
import { pdfText } from './pdf-text';

const KEY = Buffer.alloc(32, 3).toString('base64');
const env = { ENCRYPTION_KEY: KEY, SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://trypora.example' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const TOKEN = 'duffel_test_token';
const mock = createBookingMock({ base: 'https://mock.test', duffelToken: TOKEN });
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  if (u.hostname !== 'api.duffel.com') throw new Error(`unexpected host ${u.hostname}`);
  return (await mock.handle(new Request('https://mock.test/duffel' + u.pathname + u.search, { method: init.method, headers: init.headers, body: init.body })))!;
}) as typeof fetch;

type Who = { cookie: string; csrf: string };
let owner: Who, viewer: Who, ip = 1;
async function call(method: string, path: string, body?: unknown, who: Who | null = owner, from?: string) {
  const headers: Record<string, string> = { 'cf-connecting-ip': from ?? `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) };
  if (!(body instanceof FormData)) headers['content-type'] = 'application/json';
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const bytes = new Uint8Array(await res.arrayBuffer());
  while (pending.length) await Promise.all(pending.splice(0));
  const text = new TextDecoder().decode(bytes);
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* picture, PDF or empty */ }
  return { status: res.status, json, text, bytes, headers: res.headers };
}
async function login(email: string, password: string): Promise<Who> {
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: ((await r.json()) as any).csrfToken };
}
const future = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
const OUT = future(45), BACK = future(52);
const adult = (over: object = {}) => ({ type: 'adult', title: 'mr', given_name: 'Adam', family_name: 'Khan', gender: 'm', born_on: '1988-04-12', document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(900) }, ...over });
const guest = { type: 'guest', title: 'mrs', given_name: 'Sara', family_name: 'Khan' };
const contact = { email: 'adam@example.com', phone: '+447000000000' };
const flights = (over: object = {}) => call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: OUT, returnDate: BACK, adults: 1, currency: 'GBP', ...over }, null);
const hotels = () => call('POST', '/api/search', { category: 'hotels', location: 'Dubai', destination: 'DXB', departDate: OUT, returnDate: BACK, adults: 2, rooms: 1, currency: 'GBP' }, null);

async function book(kind: 'flights' | 'hotels' = 'flights', travellers?: object[], locale = 'en') {
  const s = kind === 'flights' ? await flights({ adults: travellers?.length ?? 1 }) : await hotels();
  const o = s.json.offers[0];
  const q = (await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${o.id}`, undefined, null)).json.quote;
  const r = await call('POST', '/api/checkout/book', { s: s.json.search_id, o: o.id, expected: { amount_minor: q.sell_minor, currency: q.currency }, passengers: travellers ?? [kind === 'flights' ? adult() : guest], contact, accept_terms: true, locale }, null);
  expect(r.status, r.text).toBe(200);
  const row = (await db.first<{ id: string }>('SELECT id FROM bookings WHERE ref=?', r.json.ref))!;
  return { ...r.json, id: row.id, quote: q, offer: o } as { ref: string; token: string; request: boolean; url?: string; id: string; quote: any; offer: any };
}
const look = async (b: { ref: string; token: string }, lang?: string) => (await call('POST', '/api/booking/lookup', { ref: b.ref, token: b.token, lang }, null)).json.booking;
const act = (b: { id: string }, action: string, input: object = {}, who = owner) => call('POST', `/api/admin/bookings/${b.id}/${action}`, input, who);
const detail = async (b: { id: string }, who = owner) => (await call('GET', `/api/admin/bookings/${b.id}`, undefined, who)).json.booking;
const list = async (q = '') => (await call('GET', `/api/admin/bookings?mode=test${q}`)).json;
const audits = async (action: string) => db.all<{ details: string | null }>('SELECT * FROM audit_log WHERE action=?', action);
const supplierOrders = () => mock.state.calls.filter((c) => c.method === 'POST' && /\/(air\/orders|stays\/bookings)$/.test(c.path)).length;

/** a small made-up JPEG: the right first bytes, then noise */
const jpeg = (size = 5000, seed = 7) => { const b = new Uint8Array(size); for (let i = 0; i < size; i++) b[i] = (i * seed + 13) % 251; b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const picture = (b: { ref: string; token: string }, passenger: unknown, data: Uint8Array = jpeg()) => {
  const f = new FormData();
  f.set('ref', b.ref); f.set('token', b.token); f.set('passenger', String(passenger));
  f.set('picture', new File([data as Uint8Array<ArrayBuffer>], 'passport.jpg', { type: 'image/jpeg' }));
  return call('POST', '/api/booking/passport', f, null);
};

beforeAll(async () => {
  // Explicit synthetic test fixture. An unconfigured site has no phone or offices.
  await db.run("INSERT OR REPLACE INTO content(key,locale,value,updated_at) VALUES('contacts','*',?,?)",JSON.stringify({brand:'TryPora',offices:[],whatsapp:'+966500000011'}),Date.now());
  const PW = 'correct horse battery staple';
  await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@trypora.example', password: PW }, null);
  owner = await login('owner@trypora.example', PW);
  await call('POST', '/api/admin/users', { email: 'viewer@trypora.example', password: PW, role: 'viewer' });
  viewer = await login('viewer@trypora.example', PW);
});

describe('Duffel is switched on for flights and hotels', () => {
  it('takes one token for both, copied without showing it, and only between Duffel\'s own connections', async () => {
    expect((await call('PUT', '/api/admin/connectors/duffel_main/secrets/access_token', { value: TOKEN })).status).toBe(200);
    expect((await call('PUT', '/api/admin/connectors/duffel_stays_main/secrets/access_token', { from: 'liteapi_hotels_main' })).status).toBe(400);
    expect((await call('PUT', '/api/admin/connectors/liteapi_hotels_main/secrets/access_token', { from: 'duffel_main' })).status).toBe(400);
    const r = await call('PUT', '/api/admin/connectors/duffel_stays_main/secrets/access_token', { from: 'duffel_main' });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(TOKEN);
    expect((await call('PUT', '/api/admin/connectors/duffel_stays_main/secrets/access_token', { from: 'duffel_main' }, viewer)).status).toBe(403);
    for (const id of ['duffel_main', 'duffel_stays_main']) {
      expect((await call('POST', `/api/admin/connectors/${id}/enabled`, { enabled: true })).status).toBe(200);
      expect((await call('POST', `/api/admin/connectors/${id}/health`)).json.health?.ok ?? true).toBe(true);
    }
    const test = await call('POST', '/api/admin/connectors/test', { connectorId: 'duffel_stays_main', kind: 'builtin', builtin: 'duffel_stays', definition: { radiusKm: 5 }, query: { category: 'hotels', location: 'London', departDate: OUT, returnDate: BACK, adults: 2, rooms: 1, currency: 'GBP' } });
    expect(test.json).toMatchObject({ ok: true, offerCount: 3, bookedOnCheckout: true });
    expect(test.text).not.toContain(TOKEN);
    const duffel = (await call('GET', '/api/admin/selling')).json.suppliers.find((s: any) => s.id === 'duffel');
    expect(duffel.connectors.map((c: any) => c.category).sort()).toEqual(['flights', 'hotels']);
  });
});

describe('Send booking instead of payment', () => {
  it('is how a new site starts: every supplier flight and hotel has Book now, with the markup in the price', async () => {
    const { setup } = (await call('GET', '/api/admin/selling')).json;
    expect(setup).toMatchObject({ enabled: true, checkout: { mode: 'request' } });
    expect((await call('PUT', '/api/admin/selling', { ...setup, defaultMarkup: { ...setup.defaultMarkup, percent: 10 } })).status).toBe(200);
    for (const s of [await flights(), await hotels()]) {
      expect(s.json.offers).toHaveLength(3);
      for (const o of s.json.offers) { expect(o.direct).toMatchObject({ request: true, test_mode: true }); expect(o.own_booking).toBeUndefined(); }
      expect(s.text).not.toMatch(/_supplier|supplier_amount|markup_minor/);
    }
    expect((await call('GET', '/api/pay-logos', undefined, null)).text).not.toMatch(/visa/i);
  });

  it('saves the booking without ordering or charging, and opens WhatsApp with the reference', async () => {
    const before = supplierOrders();
    const b = await book();
    expect(b.request).toBe(true);
    expect(b.url).toBeUndefined();
    expect(b.quote.request).toBe(true);
    expect(supplierOrders()).toBe(before);
    expect(mock.state.sessions.size).toBe(0);
    const p = await look(b);
    expect(p).toMatchObject({ status: 'requested', request: true, sent: false, test_mode: true, invoice: null, airline_ref: null });
    const url = new URL(p.whatsapp_url), text = url.searchParams.get('text')!;
    expect(url.origin + url.pathname).toBe('https://wa.me/966500000011');
    expect(text).toContain(b.ref);
    expect(text).toContain('LHR → JED');
    expect(text).toContain('Adam Khan');
    // nothing private goes through WhatsApp
    expect(text).not.toMatch(/P1234567|1988|adam@example\.com|447000000000/);
    expect((await look(b, 'ar')).whatsapp_url).not.toBe(p.whatsapp_url);

    expect((await call('POST', '/api/booking/sent', { ref: b.ref, token: 'x'.repeat(40) }, null)).status).toBe(404);
    expect((await call('POST', '/api/booking/sent', { ref: b.ref, token: b.token }, null)).status).toBe(200);
    expect((await look(b)).sent).toBe(true);
    // with the email address alone the booking can be seen, not changed
    expect((await call('POST', '/api/booking/lookup', { ref: b.ref, email: contact.email }, null)).status).toBe(200);
    expect((await call('POST', '/api/booking/sent', { ref: b.ref, email: contact.email }, null)).status).toBe(404);
  });

  it('lists it for the team, with the travellers\' details behind an audited button', async () => {
    const b = await book();
    const l = await list('&status=requested');
    expect(l.counts.requested).toBeGreaterThanOrEqual(2);
    expect(l.bookings.some((x: any) => x.ref === b.ref)).toBe(true);
    expect((await call('GET', '/api/admin/bookings?mode=live')).json.other_requests).toBe(l.counts.requested); // the live list points at them
    const d = await detail(b);
    expect(d).toMatchObject({ pay_mode: 'team', can_order: true, status: 'awaiting_payment' });
    expect(JSON.stringify(d)).not.toMatch(/P1234567|search_query|access_hash|passengers_enc/);
    const before = (await audits('booking.travellers')).length;
    expect((await act(b, 'travellers')).json.result).toEqual([expect.objectContaining({ given_name: 'Adam', born_on: '1988-04-12', passport: { number: 'P1234567', country: 'GB', expires_on: future(900) } })]);
    expect((await audits('booking.travellers')).length).toBe(before + 1);
    for (const action of ['travellers', 'request-check', 'request-order', 'request-complete', 'request-close']) expect((await act(b, action, {}, viewer)).status).toBe(403);
    expect((await detail(b, viewer)).can_order).toBe(false);
    // stored encrypted
    expect(JSON.stringify(await db.all('SELECT * FROM bookings'))).not.toContain('P1234567');
  });

  it('books with Duffel from the saved details once the customer has paid the team', async () => {
    const b = await book('flights', [adult(), adult({ given_name: 'Sara', title: 'mrs', gender: 'f', document: { type: 'passport', number: 'P7654321', issuing_country: 'GB', expires_on: future(900) } })]);
    const price = (await act(b, 'request-check')).json.result;
    expect(price).toMatchObject({ currency: 'GBP', searched_again: false });
    expect(price.amount_minor).toBe(price.was_minor);
    expect((await act(b, 'request-order', { paid: 'abc', method: 'cash', cost_minor: price.amount_minor })).status).toBe(400);
    expect((await act(b, 'request-order', { paid: '900.00', method: 'cash', cost_minor: price.amount_minor - 1 })).status).toBe(409); // not the price staff saw
    const before = supplierOrders();
    const r = await act(b, 'request-order', { paid: '900.00', method: 'bank_transfer', cost_minor: price.amount_minor });
    expect(r.json.result, r.text).toEqual({ status: 'confirmed' });
    expect(supplierOrders()).toBe(before + 1);
    const order = mock.state.calls.filter((c) => c.path === '/duffel/air/orders').at(-1)!.body;
    expect(order.passengers.map((p: any) => [p.given_name, p.identity_documents[0].unique_identifier])).toEqual([['Adam', 'P1234567'], ['Sara', 'P7654321']]);
    const p = await look(b);
    expect(p).toMatchObject({ status: 'confirmed', total: { amount_minor: 90000, currency: 'GBP' } });
    expect(p.whatsapp_url).toBeUndefined();
    expect(p.airline_ref).toMatch(/^[A-Z0-9]{6}$/);
    expect(p.passengers.every((x: any) => x.tickets.length === 1)).toBe(true);
    const d = await detail(b);
    expect(d.invoices).toHaveLength(1);
    expect(d.journal.length).toBeGreaterThan(0);
    const lines = await db.all<{ account: string; debit: number; credit: number }>("SELECT l.* FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.booking_id=? AND e.source_key LIKE 'sale:%'", b.id);
    const sum = (a: string) => lines.filter((x) => String(x.account) === a).reduce((n, x) => n + x.debit - x.credit, 0);
    expect(sum('1200')).toBe(90000); // money the team took, not the card provider's
    expect(sum('1100')).toBe(0);
    expect(lines.reduce((n, x) => n + x.debit - x.credit, 0)).toBe(0);
    expect((await act(b, 'request-order', { paid: '900.00', method: 'cash', cost_minor: price.amount_minor })).status).toBe(409); // never twice
    expect(supplierOrders()).toBe(before + 1);
    // refunded by hand: a credit note, no card provider
    const back = await act(b, 'refund', { amount: '100.00', reason: 'Goodwill' });
    expect(back.status, back.text).toBe(200);
    expect((await detail(b)).refunded_minor).toBe(10000);
    expect((await detail(b)).invoices).toHaveLength(2);
  });

  it('finds the same flight again when the offer has run out, and keeps the request open when Duffel refuses', async () => {
    const b = await book();
    mock.state.offers.clear();
    ctx.cache = new MemoryCache(); // (and the site's own short memory of results)
    const price = (await act(b, 'request-check')).json.result;
    expect(price.searched_again).toBe(true);
    mock.state.failNextOrder = 'refused';
    const r = await act(b, 'request-order', { paid: '300.00', method: 'cash', cost_minor: price.amount_minor });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/^Not booked: /);
    expect(await look(b)).toMatchObject({ status: 'requested' });
    expect((await detail(b)).payments).toHaveLength(0);
    expect((await act(b, 'request-order', { paid: '300.00', method: 'cash', cost_minor: price.amount_minor })).json.result).toEqual({ status: 'confirmed' });
  });

  it('asks for a person when Duffel gives no clear answer, and does not order again', async () => {
    const b = await book();
    const price = (await act(b, 'request-check')).json.result;
    mock.state.failNextOrder = 'timeout';
    const before = supplierOrders();
    expect((await act(b, 'request-order', { paid: '300.00', method: 'cash', cost_minor: price.amount_minor })).json.result).toEqual({ status: 'needs_attention' });
    expect((await act(b, 'request-order', { paid: '300.00', method: 'cash', cost_minor: price.amount_minor })).status).toBe(409);
    expect(supplierOrders()).toBe(before + 1);
  });

  it('can be completed by hand, with invoice and papers', async () => {
    const b = await book();
    const before = supplierOrders();
    expect((await act(b, 'request-complete', { paid: '250.00', method: 'cash', cost: '210.50', reference: '<b>', tickets: [] })).status).toBe(400);
    const r = await act(b, 'request-complete', { paid: '250.00', method: 'cash', cost: '210.50', reference: 'ABC123', tickets: ['065-1234567890'] });
    expect(r.status, r.text).toBe(200);
    expect(supplierOrders()).toBe(before);
    expect(await look(b)).toMatchObject({ status: 'confirmed', airline_ref: 'ABC123', total: { amount_minor: 25000 }, passengers: [{ tickets: ['065-1234567890'] }] });
    const pdf = await call('POST', '/api/booking/pdf', { ref: b.ref, token: b.token }, null);
    expect(pdf.status).toBe(200);
    const invoice = await call('POST', '/api/booking/invoice', { ref: b.ref, token: b.token }, null);
    expect(invoice.status).toBe(200);
    expect(invoice.headers.get('content-type')).toBe('application/pdf');
    expect((await pdfText(invoice.bytes)).text).toContain('£250.00');
  });

  it('can be closed with a reason, or closes by itself when the trip has started or nothing happened for a month', async () => {
    const a = await book(), b = await book(), c = await book();
    expect((await act(a, 'request-close', {})).status).toBe(400);
    expect((await act(a, 'request-close', { reason: 'Customer changed plans' })).status).toBe(200);
    expect(await look(a)).toMatchObject({ status: 'failed' });
    await db.run('UPDATE bookings SET first_departure=? WHERE id=?', future(-1), b.id);
    await db.run('UPDATE bookings SET updated_at=? WHERE id=?', Date.now() - 31 * 86400_000, c.id);
    const open = await book();
    await bookingHousekeeping(ctx);
    expect((await look(b)).status).toBe('expired');
    expect((await look(c)).status).toBe('expired');
    expect((await look(open)).status).toBe('requested');
    expect((await act(b, 'request-complete', { paid: '1.00', method: 'cash', cost: '1.00', reference: 'ABC123' })).status).toBe(409);
  });

  it('works for Duffel hotels too: request, check, book, and the key instructions reach the guest', async () => {
    const b = await book('hotels');
    expect(b.quote).toMatchObject({ request: true, category: 'hotels', passenger_types: ['guest'], documents_required: false });
    expect(b.quote.conditions[0]).toMatch(/Non-refundable/);
    const p = await look(b);
    const text = new URL(p.whatsapp_url).searchParams.get('text')!;
    expect(text).toContain('Duffel Garden Inn');
    expect(text).toContain(b.ref);
    mock.stays.freshIds = true; // Duffel's list has new ids by now
    const price = (await act(b, 'request-check')).json.result;
    mock.stays.freshIds = false;
    expect(price).toMatchObject({ amount_minor: 42700, currency: 'GBP', room: 'Standard Room · Room only' });
    expect((await act(b, 'request-order', { paid: '469.70', method: 'card_terminal', cost_minor: price.amount_minor })).json.result).toEqual({ status: 'confirmed' });
    const sent = mock.state.calls.filter((c) => c.path === '/duffel/stays/bookings' && c.method === 'POST').at(-1)!.body;
    expect(sent).toMatchObject({ guests: [{ given_name: 'Sara', family_name: 'Khan' }], email: contact.email, phone_number: contact.phone, metadata: { trypora_ref: b.ref } });
    const done = await look(b);
    expect(done).toMatchObject({ status: 'confirmed' });
    expect(done.conditions[0]).toBe('How to get into your room: Collect the key at the front desk.');
    // no clear answer, then found by our reference
    const c = await book('hotels');
    const cost = (await act(c, 'request-check')).json.result.amount_minor;
    mock.stays.failNext = 'timeout_booked';
    expect((await act(c, 'request-order', { paid: '469.70', method: 'cash', cost_minor: cost })).json.result).toEqual({ status: 'confirmed' });
  });

  it('keeps working for an old set-up that never chose, and offers no way round card payment when that is chosen', async () => {
    const { setup } = (await call('GET', '/api/admin/selling')).json;
    const old = structuredClone(setup); delete old.checkout.mode; old.enabled = false;
    await setPrivateSetting(db, 'sell_setup', JSON.stringify(old));
    expect((await call('GET', '/api/admin/selling')).json.setup).toMatchObject({ enabled: true, checkout: { mode: 'request' } });
    // card payment needs Stripe first
    expect((await call('PUT', '/api/admin/selling', { ...setup, checkout: { ...setup.checkout, mode: 'pay' } })).status).toBe(400);
    // switched off by the owner: no Book now, and the checkout is closed
    const s = await flights();
    expect((await call('PUT', '/api/admin/selling', { ...setup, enabled: false })).status).toBe(200);
    expect((await call('GET', `/api/checkout/quote?s=${s.json.search_id}&o=${s.json.offers[0].id}`, undefined, null)).status).toBe(503);
    expect((await call('PUT', '/api/admin/selling', setup)).status).toBe(200);
  });

  it('stops one visitor from making requests without end', async () => {
    holdClock();
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call('POST', '/api/checkout/book', {}, null, '203.0.113.9')).status;
    expect(last).toBe(429);
  });
});

describe('Passport pictures', () => {
  it('are saved encrypted for the right traveller, and only managers see them (audited)', async () => {
    const b = await book('flights', [adult(), adult({ given_name: 'Sara', title: 'mrs', gender: 'f' })]);
    const mine = jpeg(40_000);
    expect((await picture(b, 1, mine)).status).toBe(200);
    expect((await detail(b)).passports).toEqual([1]);
    const row = (await db.first<{ data_enc: string; bytes: number }>('SELECT * FROM booking_files WHERE booking_id=?', b.id))!;
    expect(row.bytes).toBe(40_000);
    expect(row.data_enc).not.toContain(Buffer.from(mine).toString('base64').slice(0, 60));
    const r = await call('GET', `/api/admin/bookings/${b.id}/passport/1`);
    expect(r.status).toBe(200);
    expect(Buffer.from(r.bytes).equals(Buffer.from(mine))).toBe(true);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(await audits('booking.passport_viewed')).toHaveLength(1);
    expect((await call('GET', `/api/admin/bookings/${b.id}/passport/0`)).status).toBe(404);
    expect((await call('GET', `/api/admin/bookings/${b.id}/passport/1`, undefined, viewer)).status).toBe(403);
    expect((await call('GET', `/api/admin/bookings/${b.id}/passport/1`, undefined, null)).status).toBe(401);
    expect((await detail(b, viewer)).passports).toEqual([]);
    // a second picture replaces the first
    expect((await picture(b, 1, jpeg(2000, 3))).status).toBe(200);
    expect((await call('GET', `/api/admin/bookings/${b.id}/passport/1`)).bytes).toHaveLength(2000);
    // moved to another booking in the database, it does not open
    const other = await book();
    await db.run('UPDATE booking_files SET booking_id=?, passenger=0 WHERE booking_id=?', other.id, b.id);
    expect((await call('GET', `/api/admin/bookings/${other.id}/passport/0`)).status).not.toBe(200);
  });

  it('are refused without the booking\'s own token, for travellers who do not exist, and when they are not small JPEG pictures', async () => {
    const b = await book();
    expect((await picture({ ref: b.ref, token: 'x'.repeat(43) }, 0)).status).toBe(404);
    expect((await picture(b, 1)).status).toBe(400);
    expect((await picture(b, -1)).status).toBe(400);
    expect((await picture(b, 'a')).status).toBe(400);
    expect((await picture(b, 0, new TextEncoder().encode('<html><script>alert(1)</script></html>'.repeat(60)))).status).toBe(422);
    expect((await picture(b, 0, jpeg(100))).status).toBe(422);
    expect((await picture(b, 0, jpeg(1_250_000))).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/api/booking/passport', { ref: b.ref, token: b.token, passenger: 0 }, null)).status).toBe(404); // (not a form)
    const hotel = await book('hotels');
    expect((await picture(hotel, 0)).status).toBe(400); // hotels need no passport
    await db.run('UPDATE bookings SET created_at=? WHERE id=?', Date.now() - 25 * 3600_000, b.id);
    expect((await picture(b, 0)).status).toBe(409);
    expect(await db.all('SELECT id FROM booking_files WHERE booking_id IN (?,?)', b.id, hotel.id)).toHaveLength(0);
  });

  it('are erased together with the travellers\' details', async () => {
    const b = await book();
    await picture(b, 0);
    await act(b, 'request-complete', { paid: '250.00', method: 'cash', cost: '200.00', reference: 'ABC123' });
    await db.run('UPDATE bookings SET first_departure=?, last_departure=? WHERE id=?', future(-400), future(-390), b.id);
    await bookingHousekeeping(ctx);
    await bookingHousekeeping(ctx);
    expect((await detail(b)).pii_erased).toBe(true);
    expect(await db.all('SELECT id FROM booking_files WHERE booking_id=?', b.id)).toHaveLength(0);
    const closed = await book();
    await picture(closed, 0);
    await act(closed, 'request-close', { reason: 'Not needed' });
    await db.run('UPDATE bookings SET created_at=created_at-?, updated_at=updated_at-? WHERE id=?', 400 * 86400_000, 400 * 86400_000, closed.id);
    await bookingHousekeeping(ctx);
    await bookingHousekeeping(ctx);
    expect(await db.all('SELECT id FROM booking_files WHERE booking_id=?', closed.id)).toHaveLength(0);
  });
});
