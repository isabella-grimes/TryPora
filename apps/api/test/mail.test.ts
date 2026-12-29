/** Email: the Cloudflare Email Service connection, what customers and staff get, emails written by staff, and what happens when one does not get through. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { retryMail, sendBookingEmail, getBooking } from '../src/booking';
import { letter } from '../src/mail';
import { checkOperations } from '../src/operations';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import nodemailer from 'nodemailer';
import { smtpBinding } from '../server/mail';
import { NodeDb } from '../dev/node-db';
import { createBookingMock } from '../dev/mock-booking';
import { createEmailMock, MOCK_EMAIL } from '../dev/mock-cloudflare-email';
import { holdClock } from './clock';
import { pdfText } from './pdf-text';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://trypora.example.invalid' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);
const DUFFEL = 'duffel_test_token';
const mock = createBookingMock({ base: 'https://mock.test', duffelToken: DUFFEL });
const cf = createEmailMock('https://mail.test');
const urls: string[] = [];
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  const req = (base: string) => new Request(base + u.search, { method: init.method, headers: init.headers, body: init.body });
  if (u.hostname === 'api.cloudflare.com') { urls.push(u.href); return (await cf.handle(req('https://mail.test' + u.pathname.replace('/client/v4', ''))))!; }
  if (u.hostname !== 'api.duffel.com') throw new Error(`unexpected host ${u.hostname}`);
  return (await mock.handle(req('https://mock.test/duffel' + u.pathname)))!;
}) as typeof fetch;

type Who = { cookie: string; csrf: string };
let owner: Who, manager: Who, viewer: Who, ip = 1;
async function call(method: string, path: string, body?: unknown, who: Who | null = owner) {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  while (pending.length) await Promise.all(pending.splice(0));
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
async function login(email: string, password: string): Promise<Who> {
  const r = await app.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: ((await r.json()) as any).csrfToken };
}
const future = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
async function book(email = 'adam@example.com', locale = 'en') {
  const s = (await call('POST', '/api/search', { category: 'flights', tripType: 'round', origin: 'LHR', destination: 'JED', departDate: future(45), returnDate: future(52), adults: 1, currency: 'GBP' }, null)).json;
  const o = s.offers[0];
  const q = (await call('GET', `/api/checkout/quote?s=${s.search_id}&o=${o.id}`, undefined, null)).json.quote;
  const r = await call('POST', '/api/checkout/book', {
    s: s.search_id, o: o.id, expected: { amount_minor: q.sell_minor, currency: q.currency }, contact: { email, phone: '+447000000000' }, accept_terms: true, locale,
    passengers: [{ type: 'adult', title: 'mr', given_name: 'Adam', family_name: 'Khan', gender: 'm', born_on: '1988-04-12', document: { type: 'passport', number: 'P1234567', issuing_country: 'GB', expires_on: future(900) }, nationality: 'GB' }],
  }, null);
  expect(r.status, r.text).toBe(200);
  return (await db.first<{ id: string; ref: string }>('SELECT id, ref FROM bookings WHERE ref=?', r.json.ref))!;
}
const complete = (b: { id: string }) => call('POST', `/api/admin/bookings/${b.id}/request-complete`, { paid: '500.00', method: 'bank_transfer', cost: '430.00', reference: 'ABC123', tickets: ['125-1234567890'] });
const SETUP = { enabled: true, accountId: MOCK_EMAIL.account, from: `bookings@${MOCK_EMAIL.domain}`, fromName: 'TryPora', replyTo: 'team@example.com', staffEmail: 'staff@example.com', customerRequest: true, staffAlerts: true, attachPapers: true };
const save = (over: object = {}, token?: string, who = owner) => call('PUT', '/api/admin/mail', { setup: { ...SETUP, ...over }, ...(token ? { token } : {}) }, who);
const to = (address: string) => cf.state.sent.filter((m) => m.to === address);
const events = async (id: string) => (await db.all<{ message: string }>("SELECT message FROM booking_events WHERE booking_id=? AND type='email' ORDER BY id", id)).map((e) => e.message);
const pdf = async (m: any, i: number) => (await pdfText(new Uint8Array(Buffer.from(m.attachments[i].content, 'base64')))).text;

beforeAll(async () => {
  // Explicit synthetic test fixture. An unconfigured site has no phone or offices.
  await db.run("INSERT OR REPLACE INTO content(key,locale,value,updated_at) VALUES('contacts','*',?,?)",JSON.stringify({brand:'TryPora',offices:[],whatsapp:'+966500000011'}),Date.now());
  await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@trypora.example', password: 'correct horse battery staple' }, null);
  owner = await login('owner@trypora.example', 'correct horse battery staple');
  for (const role of ['manager', 'viewer'] as const) await call('POST', '/api/admin/users', { email: `${role}@trypora.example`, role, password: `${role} password 123` });
  manager = await login('manager@trypora.example', 'manager password 123');
  viewer = await login('viewer@trypora.example', 'viewer password 123');
  await call('PUT', '/api/admin/connectors/duffel_main/secrets/access_token', { value: DUFFEL });
  await call('POST', '/api/admin/connectors/duffel_main/enabled', { enabled: true });
});
beforeEach(async () => { cf.state.sent.length = 0; cf.state.down = false; cf.state.anyone = true; await db.run('DELETE FROM rate_counters'); });

describe('before email is set up', () => {
  it('sends nothing, and bookings work', async () => {
    expect((await call('GET', '/api/admin/mail')).json).toMatchObject({ via: null, server: false, token: null, domain: 'trypora.example.invalid', setup: { enabled: false } });
    const b = await book();
    expect(cf.state.calls).toBe(0);
    expect(await events(b.id)).toEqual([]);
    expect((await call('POST', '/api/admin/mail/test', { to: 'a@example.com' })).json.error).toContain('Email is not set up');
    await db.run('DELETE FROM bookings');
  });
});

describe('the connection', () => {
  it('is changed by a super admin only, and needs everything it cannot work without', async () => {
    expect((await save({}, MOCK_EMAIL.token, manager)).status).toBe(403);
    expect((await call('DELETE', '/api/admin/mail/token', undefined, manager)).status).toBe(403);
    expect((await save()).json.error).toBe('To send through Cloudflare, enter the API token');
    expect((await save({ replyTo: '', from: '' }, MOCK_EMAIL.token)).json.error).toBe('To send through Cloudflare, enter the sender address, the reply address');
    for (const over of [{ accountId: '../../zones' }, { from: 'not an address' }, { fromName: 'A <b@example.com>' }, { fromName: 'A\r\nBcc: x@example.com' }]) expect((await save(over, MOCK_EMAIL.token)).status, JSON.stringify(over)).toBe(400);
    expect((await save({}, 'a1'.repeat(18) + 'a')).json.error).toContain('Global API Key');
    expect((await save({}, 'short')).status).toBe(400);
    expect((await call('GET', '/api/admin/mail')).json).toMatchObject({ token: null, via: null });
  });
  it('keeps the token encrypted and never gives it back', async () => {
    const r = await save({}, MOCK_EMAIL.token);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ via: 'cloudflare', sender: 'bookings@trypora.example.invalid', staff: 'staff@example.com' });
    const row = await db.first<{ ciphertext: string }>("SELECT ciphertext FROM app_secrets WHERE name='cloudflare_email_token'");
    for (const text of [r.text, row!.ciphertext, JSON.stringify(await db.all('SELECT * FROM settings')), JSON.stringify(await db.all('SELECT * FROM audit_log'))]) expect(text).not.toContain(MOCK_EMAIL.token);
    expect((await db.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'mail.%'")).map((x) => x.action)).toEqual(['mail.token_set', 'mail.setup_updated']);
  });
  it('is checked without sending anything', async () => {
    expect((await call('POST', '/api/admin/mail/check', {}, manager)).json).toEqual({ ok: true, limit: 200, sent: 0, anyone: true });
    expect((await call('POST', '/api/admin/mail/check', {}, viewer)).status).toBe(403);
    expect(urls.at(-1)).toBe(`https://api.cloudflare.com/client/v4/accounts/${MOCK_EMAIL.account}/email/sending/limits`);
    cf.state.anyone = false;
    expect((await call('POST', '/api/admin/mail/check')).json.anyone).toBe(false);
    await save({}, 'x'.repeat(40));
    expect((await call('POST', '/api/admin/mail/check')).json).toMatchObject({ ok: false, error: expect.stringContaining('does not accept the API token') });
    await save({ accountId: 'cd'.repeat(16) }, MOCK_EMAIL.token);
    expect((await call('POST', '/api/admin/mail/check')).json.error).toContain('Check the account ID');
    await save();
    expect(cf.state.sent).toEqual([]);
  });
  it('sends a test email, and says in plain words why one was refused', async () => {
    expect((await call('POST', '/api/admin/mail/test', { to: 'owner@example.com' }, viewer)).status).toBe(403);
    expect((await call('POST', '/api/admin/mail/test', { to: 'owner@example.com' }, manager)).json).toEqual({ ok: true, status: 'sent' });
    expect(cf.state.sent[0]).toMatchObject({ from: { address: 'bookings@trypora.example.invalid', name: 'TryPora' }, to: 'owner@example.com', reply_to: 'team@example.com' });
    expect((await call('POST', '/api/admin/mail/test', { to: 'later@example.com' })).json.status).toBe('queued');
    for (const [who, why] of [['bounce', 'probably does not exist'], ['blocked', 'Suppressions'], ['limit', 'limit for today'], ['busy', 'had a problem|Cloudflare']] as const) {
      const r = await call('POST', '/api/admin/mail/test', { to: `${who}@example.com` });
      expect(r.status).toBe(502);
      expect(r.json.error).toMatch(new RegExp(why));
    }
    cf.state.down = true;
    expect((await call('POST', '/api/admin/mail/test', { to: 'owner@example.com' })).json.error).toContain('HTTP 502');
    cf.state.down = false;
    await save({ from: 'bookings@elsewhere.example' });
    expect((await call('POST', '/api/admin/mail/test', { to: 'owner@example.com' })).json.error).toContain('sender\'s domain is set up');
    await save();
    const log = (await call('GET', '/api/admin/mail/log', undefined, manager)).json.emails;
    expect(log).toHaveLength(8);
    expect(log.filter((e: any) => e.status === 'failed')).toHaveLength(6);
    expect((await call('GET', '/api/admin/mail/log?status=failed')).json.emails).toHaveLength(6);
    expect((await call('GET', '/api/admin/mail/log', undefined, viewer)).status).toBe(403);
  });
});

describe('a booking request', () => {
  it('is confirmed to the customer with a WhatsApp button, and the team hears about it without personal details', async () => {
    const b = await book();
    const [mail] = to('adam@example.com');
    expect(mail.subject).toBe(`We have your booking request ${b.ref}`);
    expect(mail.text).toContain('Nothing is booked or paid yet');
    expect(mail.text).toContain('This is a test booking');
    expect(mail.text).toMatch(new RegExp(`https://wa\\.me/966500000011\\?text=\\S*${b.ref}`));
    expect(mail.html).toContain(`href="https://trypora.example.invalid/booking/?ref=${b.ref}"`);
    expect(mail.html).toContain('TryPora');
    const [staff] = to('staff@example.com');
    expect(staff.subject).toBe(`New booking request ${b.ref}`);
    expect(staff.text).toContain(`https://trypora.example.invalid/admin/#/bookings/${b.id}`);
    expect(staff.text).not.toMatch(/Khan|adam@|P1234567|\+447/);
    expect(await events(b.id)).toEqual(['Request email sent']);
  });
  it('is written in Arabic for a customer who booked in Arabic', async () => {
    const b = await book('layla@example.com', 'ar');
    const [mail] = to('layla@example.com');
    expect(mail.subject).toContain('استلمنا طلب الحجز');
    expect(mail.html).toContain('dir="rtl"');
    expect(mail.text).toContain(`https://trypora.example.invalid/ar/booking/?ref=${b.ref}`);
    expect(mail.text).not.toMatch(/Nothing is booked|View your|passenger/);
    expect(mail.text).toContain('المسافرون: 1');
    expect(mail.subject).toBe(`استلمنا طلب الحجز ${b.ref}`);
    await complete(b);
    const done = to('layla@example.com')[1];
    expect(done.subject).toContain('تم تأكيد حجزك');
    expect(done.attachments).toHaveLength(2);
  });
  it('does not let the form be used to flood somebody', async () => {
    for (let i = 0; i < 5; i++) await book('victim@example.com');
    expect(to('victim@example.com')).toHaveLength(3);
  });
  it('follows the switches', async () => {
    await save({ customerRequest: false, staffAlerts: false });
    await book('quiet@example.com');
    expect(cf.state.sent).toEqual([]);
    await save();
  });
});

describe('a confirmed booking', () => {
  it('brings the confirmation and the invoice as PDF', async () => {
    const b = await book('papers@example.com');
    const r = await complete(b);
    expect(r.status, r.text).toBe(200);
    const mail = to('papers@example.com')[1];
    expect(mail.subject).toBe(`Your booking ${b.ref} is confirmed`);
    expect(mail.text).toContain('Your confirmation and invoice are attached as PDF.');
    expect(mail.attachments.map((a: any) => [a.type, a.filename.endsWith('.pdf')])).toEqual([['application/pdf', true], ['application/pdf', true]]);
    expect(await pdf(mail, 0)).toContain('ABC123');
    expect(await pdf(mail, 1)).toContain('500.00');
    await save({ attachPapers: false });
    await call('POST', `/api/admin/bookings/${b.id}/resend-email`);
    expect(to('papers@example.com')[2].attachments).toBeUndefined();
    expect(to('papers@example.com')[2].text).not.toContain('attached');
    await save();
  });
  it('is tried again later when Cloudflare is down, once', async () => {
    const b = await book('later-on@example.com');
    cf.state.down = true;
    await complete(b);
    expect((await events(b.id)).at(-1)).toContain('could not be delivered to later-on@example.com: Cloudflare had a problem');
    cf.state.down = false;
    await retryMail(ctx); // not due yet
    expect(to('later-on@example.com')).toHaveLength(1);
    await db.run('UPDATE mail_retries SET due_at=0');
    await Promise.all([retryMail(ctx), retryMail(ctx)]);
    expect(to('later-on@example.com')).toHaveLength(2);
    expect(await db.all('SELECT * FROM mail_retries')).toEqual([]);
  });
  it('is not tried again when the address is wrong: the team is told once', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const b = await book('bounce@example.com');
    expect((await events(b.id))[0]).toContain('probably does not exist');
    expect(await db.first('SELECT attempts FROM mail_retries')).toEqual({ attempts: 4 });
    const before = cf.state.calls;
    await db.run('UPDATE mail_retries SET due_at=0');
    await retryMail(ctx);
    expect(cf.state.calls).toBe(before);
    cf.state.sent.length = 0;
    await checkOperations(ctx);
    expect(to('staff@example.com')[0].text).toContain(b.ref);
    await db.run('DELETE FROM rate_counters');
    await checkOperations(ctx);
    expect(to('staff@example.com')).toHaveLength(1);
    quiet.mockRestore();
  });
});

describe('an email written by staff', () => {
  const send = (m: object, who = manager) => call('POST', '/api/admin/mail/send', { subject: 'Your trip to Jeddah', text: 'Dear Adam,\n\nplease send us a copy of your visa.\nThank you', ...m }, who);
  it('goes to the customer of a booking, with its papers, and is kept in the history and the CRM', async () => {
    const b = await book('customer@example.com');
    expect((await send({ booking_id: b.id }, viewer)).status).toBe(403);
    expect((await send({ booking_id: b.id, invoice: true })).json.error).toContain('no invoice to attach');
    await complete(b);
    await call('GET', '/api/admin/crm'); // brings the customer into the CRM
    cf.state.sent.length = 0;
    const r = await send({ booking_id: b.id, confirmation: true, invoice: true });
    expect(r.status, r.text).toBe(200);
    const [mail] = to('customer@example.com');
    expect(mail).toMatchObject({ subject: 'Your trip to Jeddah', reply_to: 'team@example.com' });
    expect(mail.html).toContain('please send us a copy of your visa.<br>Thank you');
    expect(mail.attachments).toHaveLength(2);
    expect((await events(b.id)).at(-1)).toContain('Email to the customer: Your trip to Jeddah');
    const person = (await db.first<{ id: string }>("SELECT id FROM crm_contacts WHERE email_key='customer@example.com'"))!;
    const d = (await call('GET', `/api/admin/crm/contacts/${person.id}`)).json;
    expect(d.activities[0]).toMatchObject({ kind: 'email', created_by: 'manager@trypora.example', text: expect.stringContaining('copy of your visa') });
    expect((await send({ contact_id: person.id })).json.ok).toBe(true);
    expect(to('customer@example.com')).toHaveLength(2);
    // forgetting the person also removes them from the sending log
    await call('DELETE', `/api/admin/crm/contacts/${person.id}`);
    expect(await db.all("SELECT * FROM email_log WHERE to_email='customer@example.com'")).toEqual([]);
  });
  it('needs exactly one real address, and what was typed cannot become HTML', async () => {
    expect((await send({})).json.error).toBe('Choose who gets the email');
    expect((await send({ to: 'a@example.com', contact_id: 'x' })).status).toBe(400);
    expect((await send({ contact_id: 'nobody' })).status).toBe(404);
    for (const bad of ['a@example.com, b@example.com', 'a@example.com\nBcc: b@example.com', 'nobody']) expect((await send({ to: bad })).status, bad).toBe(400);
    await send({ to: 'new@example.com', subject: 'One\r\nBcc: other@example.com', text: '<script>alert(1)</script> "https://example.com/a?b=1&c=2" <img src=x>' });
    const [mail] = to('new@example.com');
    expect(mail.subject).toBe('One Bcc: other@example.com');
    expect(mail.html).not.toMatch(/<script|<img/);
    expect(mail.html).toContain('<a href="https://example.com/a?b=1&amp;c=2"');
  });
  it('is limited, so a stolen session cannot send without end', async () => {
    holdClock();
    let last = 200;
    for (let i = 0; i < 31; i++) last = (await send({ to: 'many@example.com' })).status;
    expect(last).toBe(429);
    expect(to('many@example.com')).toHaveLength(30);
  });
});

describe('without Cloudflare', () => {
  it('uses what the server was started with, with the same papers and reply address', async () => {
    await save({ enabled: false });
    const own: any[] = [];
    const server = { ...ctx, env: { ...env, EMAIL_FROM: 'smtp@example.org', EMAIL: { send: async (m: unknown) => { own.push(m); return { messageId: '1' }; } } } };
    const b = await db.first<{ id: string }>("SELECT id FROM bookings WHERE status='confirmed' LIMIT 1");
    await sendBookingEmail(server, (await getBooking(ctx, b!.id))!, 'confirmed');
    expect(own[0]).toMatchObject({ from: { email: 'smtp@example.org' }, replyTo: 'team@example.com' });
    expect(own[0].attachments[0]).toMatchObject({ type: 'application/pdf', disposition: 'attachment' });
    expect(cf.state.sent).toEqual([]);
    await save();
  });
  it('SMTP gets the reply address and the papers too', async () => {
    const real = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const spy = vi.spyOn(nodemailer, 'createTransport').mockReturnValueOnce(real as any);
    const smtp = smtpBinding({ SMTP_HOST: 'example.org', EMAIL_FROM: 'a@example.org' })!;
    const content = Buffer.from('%PDF-1.7 test').toString('base64');
    const raw = String(((await smtp.send({ from: { email: 'a@example.org', name: 'TryPora' }, to: 'b@example.org', subject: 'Papers', text: 'Hello', html: '<p>Hello</p>', replyTo: 'team@example.org', attachments: [{ filename: 'invoice.pdf', content, type: 'application/pdf', disposition: 'attachment' }] })) as any).message);
    expect(raw).toMatch(/^Reply-To: team@example\.org\r?$/m);
    expect(raw).toContain('filename=invoice.pdf');
    expect(raw).toContain(content);
    spy.mockRestore();
  });
});

it('writes both versions of an email with the same words', async () => {
  const l = await letter(ctx, { lines: ['Hello & welcome'], button: { label: 'Open', url: 'https://example.com/?a=1&b=2' }, after: ['Bye'] });
  expect(l.text).toMatch(/Hello & welcome\nOpen: https:\/\/example\.com\/\?a=1&b=2\nBye/);
  expect(l.html).toContain('Hello &amp; welcome');
  expect(l.html).toContain('href="https://example.com/?a=1&amp;b=2"');
});
