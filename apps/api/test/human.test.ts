/** Bot protection (Cloudflare Turnstile): the keys have to prove themselves, every protected form needs a real answer, and nobody gets locked out by a mistake. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { holdClock } from './clock';

const SITE = '0x4AAAAAAAsitekey-test_1', SECRET = '0x4AAAAAAAsecretkey-test_1234567890abc', OTHER = '0x4AAAAAAAothersecret-test_12345678901';
const env = { ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelinktravel.com' } as unknown as Env;
const db = new NodeDb(':memory:');
const pending: Promise<unknown>[] = [];
const ctx: AppContext = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false };
const app = createApp(() => ctx);

/** Cloudflare: knows one secret key; a token is "action|hostname|number" and works once. */
const cf = { secret: SECRET, mode: 'ok' as 'ok' | 'down' | 'garbage' | 'testing', used: new Map<string, string>(), asked: [] as URLSearchParams[] };
globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.hostname === 'cloudflare-dns.com') return new Response(JSON.stringify({ Answer: u.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] }), { headers: { 'content-type': 'application/json' } });
  if (u.href !== 'https://challenges.cloudflare.com/turnstile/v0/siteverify') throw new Error(`unexpected address ${u.href}`);
  const p = new URLSearchParams(String(init.body));
  cf.asked.push(p);
  if (cf.mode === 'down') return new Response('', { status: 502 });
  if (cf.mode === 'garbage') return new Response('<html>');
  const answer = (o: object) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
  if (cf.mode === 'testing') return answer({ success: true, hostname: 'example.com', 'error-codes': [], metadata: { result_with_testing_key: true } });
  if (p.get('secret') !== cf.secret) return answer({ success: false, 'error-codes': ['invalid-input-secret'] });
  const [action, hostname, n] = p.get('response')!.split('|');
  if (!n) return answer({ success: false, 'error-codes': ['invalid-input-response'] });
  const key = p.get('response')!, id = p.get('idempotency_key')!;
  if (cf.used.has(key) && cf.used.get(key) !== id) return answer({ success: false, 'error-codes': ['timeout-or-duplicate'] });
  cf.used.set(key, id);
  return answer({ success: true, action, hostname, 'error-codes': [] });
}) as typeof fetch;

type Who = { cookie: string; csrf: string };
let owner: Who, manager: Who, viewer: Who, ip = 1, n = 0;
const token = (action: string, host = 'gracelinktravel.com') => `${action}|${host}|${++n}`;
async function call(method: string, path: string, body?: unknown, o: { who?: Who | null; token?: string; ip?: string } = {}) {
  const who = o.who === undefined ? owner : o.who;
  const res = await app.request(path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': o.ip ?? `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...(o.token ? { 'cf-turnstile-response': o.token } : {}) },
  });
  const text = await res.text();
  while (pending.length) await Promise.all(pending.splice(0));
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}
const PASSWORD = 'correct horse battery staple';
const login = (email: string, password: string, t?: string) => call('POST', '/api/admin/login', { email, password }, { who: null, token: t });
const who = (r: Awaited<ReturnType<typeof login>>): Who => ({ cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: r.json.csrfToken });
const save = (setup: object, secret?: string, w = owner) => call('PUT', '/api/admin/protection', { setup, ...(secret ? { secret } : {}) }, { who: w });
const test = (t = token('setup')) => call('POST', '/api/admin/protection/test', { token: t });
const isOn = async () => (await call('GET', '/api/human', undefined, { who: null })).json;

beforeAll(async () => {
  await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: PASSWORD }, { who: null });
  owner = who(await login('owner@gracelink.example', PASSWORD));
  for (const r of ['manager', 'viewer']) await call('POST', '/api/admin/users', { email: `${r}@gracelink.example`, role: r, password: `${r} password 123` });
  manager = who(await login('manager@gracelink.example', 'manager password 123'));
  viewer = who(await login('viewer@gracelink.example', 'viewer password 123'));
});
beforeEach(() => { cf.mode = 'ok'; cf.secret = SECRET; cf.asked.length = 0; delete env.BOT_CHECK; });

describe('setting it up', () => {
  it('is off at first, and Cloudflare is not asked about anything', async () => {
    expect(await isOn()).toEqual({ forms: null, login: null });
    expect((await call('POST', '/api/services/request', {}, { who: null })).status).toBe(400); // the form's own answer
    expect(cf.asked).toHaveLength(0);
  });
  it('only a super admin changes it, and a viewer does not see it', async () => {
    expect((await save({ siteKey: SITE }, SECRET, manager)).status).toBe(403);
    expect((await call('POST', '/api/admin/protection/test', { token: 'x' }, { who: manager })).status).toBe(403);
    expect((await call('DELETE', '/api/admin/protection/secret', undefined, { who: manager })).status).toBe(403);
    expect((await call('GET', '/api/admin/protection', undefined, { who: viewer })).status).toBe(403);
    expect((await call('GET', '/api/admin/protection', undefined, { who: null })).status).toBe(401);
  });
  it('tells the two keys apart, so that the secret one can never be shown to visitors', async () => {
    const mixed = await save({ siteKey: SECRET }, SITE);
    expect(mixed.status).toBe(400);
    expect(mixed.json.issues[0].message).toMatch(/not a site key/);
    expect((await save({ siteKey: SITE }, SITE)).json.error).toMatch(/not a secret key/);
    expect((await isOn()).forms).toBeNull();
  });
  it("refuses Cloudflare's test keys, which let everybody through", async () => {
    expect((await save({ siteKey: '1x00000000000000000000AA' }, SECRET)).json.error).toMatch(/test keys/);
    expect((await save({ siteKey: SITE }, '1x0000000000000000000000000000000AA')).json.error).toMatch(/test keys/);
  });
  it('keeps the secret key encrypted and never gives it back', async () => {
    const r = await save({ siteKey: SITE }, SECRET);
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toContain(SECRET);
    const row = await db.first<{ ciphertext: string; hint: string }>("SELECT ciphertext, hint FROM app_secrets WHERE name='turnstile_secret'");
    expect(row!.ciphertext).not.toContain('secretkey');
    expect(JSON.stringify(await db.all('SELECT * FROM audit_log'))).not.toContain(SECRET);
  });
  it('cannot be switched on before the keys passed the test', async () => {
    const r = await save({ siteKey: SITE, forms: true, login: true });
    expect(r.status).toBe(409);
    // not even together with new keys
    expect((await save({ siteKey: SITE, forms: true, login: true }, SECRET)).json.setup).toMatchObject({ forms: false, login: false, provenAt: null });
    expect(await isOn()).toEqual({ forms: null, login: null });
  });
  it('says what is wrong when the test fails', async () => {
    cf.secret = OTHER;
    expect((await test()).json.error).toMatch(/does not accept the secret key/);
    cf.secret = SECRET;
    expect((await test('made-with-another-widget')).json.error).toMatch(/do not belong together/);
    expect((await test(token('setup', 'evil.example'))).json.error).toMatch(/another website/);
    expect((await test(token('booking'))).status).toBe(400);
    cf.mode = 'down';
    expect((await test()).json.error).toMatch(/did not answer/);
    cf.mode = 'testing';
    expect((await test()).status).toBe(400);
    expect((await call('GET', '/api/admin/protection')).json.setup.provenAt).toBeNull();
  });
  it('goes on after the test, and visitors only learn the site key', async () => {
    expect((await test()).json.setup.provenAt).toBeGreaterThan(0);
    expect((await save({ siteKey: SITE, forms: true })).status).toBe(200);
    expect(await isOn()).toEqual({ forms: SITE, login: null });
  });
});

describe('the forms', () => {
  const FORMS: [string, string][] = [['/api/checkout/book', 'booking'], ['/api/checkout/tour/book', 'tour'], ['/api/visa/request', 'visa'], ['/api/visa/apply', 'visa'], ['/api/visa/check', 'visa_check'], ['/api/services/request', 'service']];
  it.each(FORMS)('%s needs an answer made for it', async (path, action) => {
    const send = (t?: string) => call('POST', path, {}, { who: null, token: t });
    const refused = async (t?: string) => { const r = await send(t); expect(r.status, t).toBe(403); expect(r.json.code).toBe('human_check'); };
    await refused();
    expect(cf.asked).toHaveLength(0); // nothing to ask about
    await refused('made up');
    await refused(token(action, 'evil.example'));
    await refused(token(action === 'visa' ? 'service' : 'visa'));
    await refused('x'.repeat(2049));
    const good = token(action), r = await send(good);
    expect(r.json?.code).not.toBe('human_check');
    expect([400, 404]).toContain(r.status); // the form's own answer to an empty form
    await refused(good); // works once
  });
  it('accepts www too, and never sends the visitor\'s address to Cloudflare', async () => {
    expect((await call('POST', '/api/services/request', {}, { who: null, token: token('service', 'www.gracelinktravel.com') })).status).toBe(400);
    expect([...cf.asked[0].keys()].sort()).toEqual(['idempotency_key', 'response', 'secret']);
  });
  it('refuses when Cloudflare gives no clear yes', async () => {
    for (const mode of ['down', 'garbage'] as const) {
      cf.mode = mode;
      expect((await call('POST', '/api/services/request', {}, { who: null, token: token('service') })).status).toBe(503);
    }
    cf.mode = 'testing';
    expect((await call('POST', '/api/services/request', {}, { who: null, token: token('service') })).status).toBe(403);
    cf.mode = 'ok'; cf.secret = OTHER; // changed in Cloudflare
    expect((await call('POST', '/api/services/request', {}, { who: null, token: token('service') })).status).toBe(503);
  });
  it('one visitor cannot make the server ask Cloudflare without end', async () => {
    holdClock();
    const all = [];
    for (let i = 0; i < 32; i++) all.push((await call('POST', '/api/services/request', {}, { who: null, token: 'made up', ip: '203.0.113.9' })).status);
    expect(all.slice(0, 30).every((s) => s === 403)).toBe(true);
    expect(all.slice(30)).toEqual([429, 429]);
  });
  it('leaves everything else open: search, the booking page, Stripe', async () => {
    for (const [path, body] of [['/api/search', {}], ['/api/booking/lookup', {}], ['/api/payments/stripe/webhook', {}]] as const) expect((await call('POST', path, body, { who: null })).json?.code).not.toBe('human_check');
  });
});

describe('signing in', () => {
  it('needs the answer once it is on for the admin panel, before the password is looked at', async () => {
    expect((await login('owner@gracelink.example', PASSWORD)).status).toBe(200);
    await save({ siteKey: SITE, forms: true, login: true });
    const r = await login('owner@gracelink.example', PASSWORD);
    expect([r.status, r.json.code]).toEqual([403, 'human_check']);
    expect((await login('owner@gracelink.example', PASSWORD, token('booking'))).status).toBe(403);
    expect((await login('owner@gracelink.example', 'wrong password', token('login'))).status).toBe(401);
    expect((await login('owner@gracelink.example', PASSWORD, token('login'))).status).toBe(200);
  });
  it('BOT_CHECK=off on the server is the way back in', async () => {
    cf.mode = 'down';
    expect((await login('owner@gracelink.example', PASSWORD, token('login'))).status).toBe(503);
    env.BOT_CHECK = 'off';
    expect((await login('owner@gracelink.example', PASSWORD)).status).toBe(200);
    expect(await isOn()).toEqual({ forms: null, login: null });
    expect((await call('GET', '/api/admin/protection')).json.off).toBe(true);
  });
  it('new keys switch it off until they are tested, and so does removing the secret key', async () => {
    expect((await save({ siteKey: SITE, forms: true, login: true }, OTHER)).json.setup).toMatchObject({ forms: false, login: false, provenAt: null });
    expect((await login('owner@gracelink.example', PASSWORD)).status).toBe(200);
    cf.secret = OTHER;
    await test();
    expect((await save({ siteKey: SITE, forms: true, login: true })).json.setup).toMatchObject({ forms: true, login: true });
    expect((await call('DELETE', '/api/admin/protection/secret')).json).toMatchObject({ secret: null, setup: { forms: false, login: false, provenAt: null } });
    expect(await isOn()).toEqual({ forms: null, login: null });
    expect((await db.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'protection.%'")).map((a) => a.action)).toEqual(expect.arrayContaining(['protection.secret_set', 'protection.tested', 'protection.updated', 'protection.secret_deleted']));
  });
});
