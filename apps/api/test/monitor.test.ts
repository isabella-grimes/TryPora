/** Monitoring: errors are kept clean of personal details, the last day is told right, and the dashboard says what is really in the database. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeDb } from '../dev/node-db';
import { createApp, scheduled } from '../src/app';
import { setAppSecret } from '../src/app-secrets';
import { healthLights, pruneMonitoring, recordProblem, report, scrub, step } from '../src/monitor';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { BuiltinDuffelSchema, createConnector, getSettings, now, saveSettings, setPrivateSetting } from '../src/repo';
import { systemStatus, type Part } from '../src/system';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'), SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://trypora.example.invalid' } as unknown as Env;
const pending: Promise<unknown>[] = [];
const settle = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
const make = (more: Partial<AppContext> = {}): AppContext => ({ db: new NodeDb(':memory:'), cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false, ...more });
globalThis.fetch = vi.fn(async () => { throw new Error('no network in this test'); }) as typeof fetch;
const log = vi.spyOn(console, 'error').mockImplementation(() => {});
afterAll(() => log.mockRestore());

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const errorsOf = (app: AppContext) => app.db.all<any>('SELECT * FROM app_errors ORDER BY last_at DESC, id');

let n = 0;
/** A booking with only what the dashboard reads. */
async function booking(app: AppContext, o: Record<string, unknown> = {}) {
  const id = `bk${++n}`, at = Number(o.confirmed_at ?? o.created_at ?? now());
  const row: Record<string, unknown> = { id, ref: `GL${String(n).padStart(6, '0')}`, status: 'confirmed', category: 'flights', connector_id: 'c', supplier: 'duffel', search_id: 's', offer_id: 'o', supplier_offer_id: 'x', offer: '{}', summary: 'LHR to JED', passenger_count: 1, lead_name: 'Sample Person', email: 'sample@example.org', phone: '+440000000', currency: 'GBP', sell_minor: 10000, supplier_minor: 9000, supplier_currency: 'GBP', markup_minor: 1000, vat_minor: 0, access_hash: 'h', expires_at: at + HOUR, created_at: at, updated_at: at, test_mode: 0, pay_mode: 'own', confirmed_at: at, ...o };
  if (row.status !== 'confirmed' && row.status !== 'cancelled') row.confirmed_at = null;
  await app.db.run(`INSERT INTO bookings(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`, ...Object.values(row));
  return id;
}

const duffel = (app: AppContext) => createConnector(app.db, { id: 'duffel_main', kind: 'builtin', builtin: 'duffel', definition: BuiltinDuffelSchema.parse({}), enabled: true });

describe('what is kept of an error', () => {
  it('has no personal details and no keys in it', () => {
    for (const [text, gone, stays] of [
      ['Mailbox sample.person+x@example.co.uk is full', 'sample', 'is full'],
      ['GET https://api.example.com/v1/orders?token=abc123&name=Jane%20Doe failed', 'Jane', 'https://api.example.com/v1/orders?token=…&name=… failed'],
      ['Authorization: Bearer abc.def-ghi123 refused', 'abc.def', 'refused'],
      ['key sk_live_51Habcdefghijk is wrong', '51Habc', 'is wrong'],
      ['token duffel_test_Abc-123_xyz expired', 'Abc-123', 'expired'],
      ['call +44 7700 900011 now', '900011', 'call'],
      ['card 4242 4242 4242 4242 declined', '4242', 'declined'],
      ['passport 123456789 is not valid', '123456789', 'is not valid'],
      ['document AB1234567 has expired', '1234567', 'has expired'],
      ['order ord_0000AbCdEf123456789012 not found', 'AbCdEf', 'not found'],
    ]) { const s = scrub(text); expect(s, text).not.toContain(gone); expect(s, text).toContain(stays); }
  });
  it('still says what happened and where', () => {
    for (const same of ['Cannot read properties of undefined (reading \'price\')', 'HTTP 503 after 12000 ms', 'no such column: totp_enc', 'at apps/api/src/booking.ts:1224:11']) expect(scrub(same)).toBe(same);
    const t = Date.now(); scrub('a.'.repeat(50_000) + '@'); scrub('1 '.repeat(50_000)); scrub('?a='.repeat(50_000));
    expect(Date.now() - t).toBeLessThan(300);
  });
});

describe('the error log', () => {
  it('is one line for the same problem, however often it happens, and opens again after it was solved', async () => {
    const app = make();
    for (const ms of [11, 220]) report(app, 'Search', new Error(`No answer after ${ms} ms`)); // at the same moment
    report(app, 'Search', new Error('Something else'));
    report(app, 'Moving a booking on', new TypeError('x is not a function'), { job: true, booking: 'bk1' });
    await settle();
    report(app, 'Search', new Error('No answer after 3303 ms')); await settle(); // the newest text is the one shown
    const all = await errorsOf(app);
    expect(all).toHaveLength(3);
    const first = all.find((e) => /No answer/.test(e.message));
    expect(first).toMatchObject({ source: 'server', place: 'Search', message: 'No answer after 3303 ms', count: 3, solved_at: null, booking_id: null });
    expect(first.detail).toMatch(/monitor\.test\.ts/); expect(first.detail).not.toContain('/home/');
    expect(all.find((e) => e.source === 'job')).toMatchObject({ booking_id: 'bk1', count: 1 });
    expect((await app.db.all<any>('SELECT source, n FROM app_error_hours ORDER BY source'))).toEqual([{ source: 'job', n: 1 }, { source: 'server', n: 4 }]);
    await app.db.run('UPDATE app_errors SET solved_at=?, solved_by=? WHERE id=?', now(), 'a@b.c', first.id);
    report(app, 'Search', new Error('No answer after 5 ms')); await settle();
    expect(await app.db.first('SELECT count, solved_at, solved_by FROM app_errors WHERE id=?', first.id)).toEqual({ count: 4, solved_at: null, solved_by: null });
  });

  it('never throws and never fails the work it stands in, even without a database', async () => {
    const app = make({ db: { all: async () => { throw new Error('gone'); }, first: async () => { throw new Error('gone'); }, run: async () => { throw new Error('gone'); }, batch: async () => { throw new Error('gone'); } } });
    for (const e of [new Error('x'), 'text', null, undefined, 7, { a: 1 }]) expect(() => report(app, 'Somewhere', e)).not.toThrow();
    await expect(settle()).resolves.toBeUndefined();
    let after = false;
    await step(app, 'One part', async () => { throw new Error('broken'); }); after = true;
    expect(after).toBe(true);
    await settle();
  });

  it('writes no more than a fixed number a minute', async () => {
    vi.useFakeTimers({ now: Date.now() + 10 * MIN });
    try {
      const app = make();
      for (let i = 0; i < 300; i++) await recordProblem(app, { source: 'server', place: 'Storm', message: `kind ${'abcdefghij'[i % 10]}` });
      expect((await app.db.first<any>('SELECT SUM(count) AS n FROM app_errors')).n).toBe(120);
    } finally { vi.useRealTimers(); }
  });
});

describe('the last 24 hours', () => {
  const T = Date.UTC(2026, 11, 27, 12, 7);
  const line = (app: AppContext, at: number, state = 'ok') => app.db.run('INSERT INTO health_checks(at,state,parts,ms) VALUES(?,?,?,?)', at, state, '{}', 5);

  it('is empty before the first check', async () => {
    const l = await healthLights(make(), T);
    expect(l.states).toBe('-'.repeat(96)); expect(l).toMatchObject({ day: null, month: null, since: null, step: 15 * MIN });
    expect(l.from).toBe(Date.UTC(2026, 11, 26, 12, 15));
  });

  it('shows each quarter of an hour, also when the timer drifts across the quarters', async () => {
    const app = make();
    for (let at = T - 26 * HOUR, i = 0; at <= T; at += 15 * MIN + (i++ % 3) * 1500) await line(app, at);
    const l = await healthLights(app, T);
    expect(l.states).toBe('o'.repeat(96)); expect(l.day).toBe(1); expect(l.month).toBe(1);
  });

  it('shows when the server was off, and counts it', async () => {
    const app = make();
    for (let at = T - 24 * HOUR; at <= T; at += 15 * MIN) if (!(at > T - 6 * HOUR && at < T - 4 * HOUR)) await line(app, at, at === T - 2 * HOUR ? 'bad' : at === T - HOUR ? 'warn' : 'ok');
    const l = await healthLights(app, T);
    expect(l.states).toHaveLength(96);
    expect([...l.states].filter((x) => x === 'x')).toHaveLength(7); expect(l.states).toMatch(/^o+x{7}o+bo+wo+$/);
    expect(l.day).toBeCloseTo(1 - 1.75 / 24, 3);
    expect((await healthLights(app, T + 3 * HOUR)).states).toMatch(/x{10,12}.?$/); // stopped, and nobody started it again
  });

  it('does not call the time before the first check a failure', async () => {
    const app = make();
    for (let at = T - 3 * HOUR; at <= T; at += 15 * MIN) await line(app, at);
    const l = await healthLights(app, T);
    expect(l.states).toMatch(/^-{83,84}o{12,13}$/); expect(l.day).toBe(1);
  });
});

describe('the parts of the system', () => {
  const part = (p: Part[], id: string) => p.find((x) => x.id === id);
  it('says what is missing on a new server, without calling it broken', async () => {
    const app = make({ server: () => ({ started: now(), disk: { free: 40 * 1024 ** 3, total: 80 * 1024 ** 3, database: 5 * 1024 ** 2 }, site: { at: now() - HOUR, ok: true, building: false } }) });
    await createApp(() => app).request('/api/health'); // adds the built-in suppliers
    const p = await systemStatus(app);
    expect(p.filter((x) => x.state === 'bad' && x.id !== 'payments').map((x) => x.id)).toEqual([]);
    expect(p.filter((x) => x.missing).map((x) => x.id)).toEqual(['suppliers', 'mail', 'protection']);
    expect(part(p, 'disk')).toMatchObject({ state: 'ok', text: '40 GB free of 80 GB. The database takes 5 MB.' });
    expect(part(p, 'site')).toMatchObject({ state: 'ok', text: 'Built 1 hour ago.' });
    expect(part(p, 'backups')).toBeUndefined(); // not on this kind of server
  });

  it('notices a full disk, a failed site build and work that stopped', async () => {
    let started = now() - HOUR;
    const app = make({ server: () => ({ started, disk: { free: 300 * 1024 ** 2, total: 80 * 1024 ** 3, database: 1 }, site: { at: now(), ok: false, building: false } }) });
    await app.db.run("INSERT INTO health_checks(at,state,parts,ms) VALUES(?,'ok','{}',1)", now() - 3 * HOUR);
    const p = await systemStatus(app);
    expect(part(p, 'disk')).toMatchObject({ state: 'bad' }); expect(part(p, 'disk')!.text).toContain('Make room soon');
    expect(part(p, 'site')).toMatchObject({ state: 'warn' });
    expect(part(p, 'jobs')).toMatchObject({ state: 'bad' }); expect(part(p, 'jobs')!.text).toBe('Has not run since 3 hours ago. It should run every 15 minutes: restart the server.');
    started = now() - 20_000; // a server that has just started again has nothing to restart
    expect(part(await systemStatus(app), 'jobs')).toMatchObject({ state: 'ok', text: 'The server has just started. The first run comes within a minute.' });
    app.server = undefined; // on Cloudflare
    expect(part(await systemStatus(app), 'jobs')!.text).toContain('cron trigger');
    expect(part(await systemStatus(app, { atWork: true }), 'jobs')).toMatchObject({ state: 'ok' });
  });

  it('follows a supplier, a partner and the emails', async () => {
    const app = make(); await duffel(app);
    await app.db.run("UPDATE connectors SET health_status='down', health_message='HTTP 401', health_checked_at=? WHERE id='duffel_main'", now() - 5 * MIN);
    let p = await systemStatus(app);
    expect(part(p, 'connector:duffel_main')).toMatchObject({ state: 'bad', text: 'Does not answer: searches go on without it. HTTP 401. Checked 5 minutes ago.', href: '/suppliers' });
    expect(part(p, 'suppliers')).toBeUndefined();
    await app.db.run("UPDATE connectors SET health_status='healthy' WHERE id='duffel_main'");
    expect(part(await systemStatus(app), 'connector:duffel_main')).toMatchObject({ state: 'ok' });
    await setPrivateSetting(app.db, 'mail_setup', JSON.stringify({ enabled: true, accountId: 'a'.repeat(32), from: 'bookings@example.org' }));
    await setAppSecret(app, 'cloudflare_email_token', 'token-token-token', 'u');
    const mail = (status: string, at: number, error: string | null = null) => app.db.run('INSERT INTO email_log(id,at,kind,to_email,subject,via,status,error) VALUES(?,?,?,?,?,?,?,?)', `m${++n}`, at, 'staff', 'a@b.c', 's', 'cloudflare', status, error);
    p = await systemStatus(app);
    if (part(p, 'mail')!.state === 'ok') { // the stored set-up has the shape this test knows
      await mail('sent', now() - HOUR); await mail('failed', now() - MIN, 'Cloudflare did not answer');
      expect(part(await systemStatus(app), 'mail')).toMatchObject({ state: 'warn', text: 'The last email could not be sent: Cloudflare did not answer.' });
      await mail('sent', now());
      expect(part(await systemStatus(app), 'mail')).toMatchObject({ state: 'warn', text: '2 emails sent in the last 24 hours, 1 not.' });
    } else throw new Error(part(p, 'mail')!.text);
  });
});

describe('the 15-minute work', () => {
  it('goes on when one part fails, reports it, and leaves a line for the 24 hours', async () => {
    const app = make();
    const all = app.db.all.bind(app.db);
    app.db.all = (async (sql: string, ...p: unknown[]) => { if (/FROM mail_retries WHERE due_at/.test(sql) || /FROM bookings WHERE status='authorized'/.test(sql)) throw new Error('disk I/O error'); return all(sql, ...p); }) as typeof app.db.all;
    await saveSettings(app.db, { autoRates: false });
    await app.db.run("INSERT INTO rate_counters(key,count,expires_at) VALUES('old',1,1)");
    await scheduled(app); await settle();
    expect((await errorsOf(app)).map((e) => [e.source, e.place, e.message])).toEqual(expect.arrayContaining([['job', 'Bookings in progress', 'disk I/O error']]));
    expect(await app.db.first("SELECT 1 FROM rate_counters WHERE key='old'")).toBeNull();
    expect(await app.db.all('SELECT state FROM health_checks')).toHaveLength(1);
  });

  it('deletes old lines with the other logs', async () => {
    const app = make(), t = now();
    for (const [id, last, solved] of [['old', t - 40 * DAY, null], ['solved', t - 9 * DAY, t - 8 * DAY], ['fresh', t - DAY, null], ['just solved', t - DAY, t - DAY]] as const) await app.db.run("INSERT INTO app_errors(id,source,place,message,first_at,last_at,solved_at) VALUES(?,'server','p','m',?,?,?)", id, last, last, solved);
    await app.db.run("INSERT INTO health_checks(at,state,parts,ms) VALUES(?,'ok','{}',1),(?,'ok','{}',1)", t - 100 * DAY, t);
    await pruneMonitoring(app, (await getSettings(app.db)).logRetentionDays);
    expect((await errorsOf(app)).map((e) => e.id).sort()).toEqual(['fresh', 'just solved']);
    expect(await app.db.all('SELECT at FROM health_checks')).toEqual([{ at: t }]);
  });
});

describe('the dashboard', () => {
  let ctx = make();
  const app = createApp(() => ctx);
  type Who = { cookie: string; csrf: string };
  let owner: Who, viewer: Who, ip = 1;
  async function call(method: string, path: string, body?: unknown, who: Who | null = owner, headers: Record<string, string> = {}) {
    const res = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/140 Safari/537', 'cf-connecting-ip': `198.51.100.${(++ip % 200) + 20}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...headers } });
    const text = await res.text(); await settle();
    let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ }
    return { status: res.status, json, headers: res.headers };
  }
  const login = async (email: string, password: string): Promise<Who> => { const r = await call('POST', '/api/admin/login', { email, password }, null); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: r.json.csrfToken }; };
  const look = async (q = 'fresh=1', who = owner) => (await call('GET', `/api/admin/overview?${q}`, undefined, who)).json;
  beforeAll(async () => {
    await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@trypora.example', password: 'correct horse battery staple' }, null);
    owner = await login('owner@trypora.example', 'correct horse battery staple');
    await call('POST', '/api/admin/users', { email: 'viewer@trypora.example', role: 'viewer', password: 'viewer password 123' });
    viewer = await login('viewer@trypora.example', 'viewer password 123');
  });
  beforeEach(async () => { for (const t of ['bookings', 'app_errors', 'app_error_hours', 'visits', 'searches', 'clicks', 'visa_requests', 'provider_logs']) await ctx.db.run(`DELETE FROM ${t}`); ctx.cache = new MemoryCache(); });

  it('needs a login', async () => {
    for (const [m, p] of [['GET', 'overview'], ['GET', 'overview/light'], ['GET', 'find?q=ab'], ['GET', 'errors'], ['PUT', 'errors/x'], ['POST', 'errors/solve-all']]) expect((await call(m, `/api/admin/${p}`, m === 'GET' ? undefined : {}, null)).status, p).toBe(401);
  });

  it('works on an empty database', async () => {
    const d = await look();
    expect(d).toMatchObject({ mode: 'live', modes: { live: 0, test: 0 }, sales: [], todo: [], bookings: [], errors: { open: 0, today: 0, website: 0, latest: [] }, traffic: { visitors: [0, 0], searches: [0, 0], noResults: 0, searchMs: null, week: { visitors: 0, searches: 0, started: 0, confirmed: 0 } } });
    expect(d.lights.states).toHaveLength(96); expect(d.traffic.hours).toHaveLength(24);
  });

  it('counts the sales of each currency by itself, and compares with the time before', async () => {
    const t = now(), today = Math.floor(t / DAY) * DAY;
    await booking(ctx, { confirmed_at: t, sell_minor: 50000, supplier_minor: 45000 });
    await booking(ctx, { confirmed_at: today, sell_minor: 1000, supplier_minor: 900, status: 'cancelled' });
    await booking(ctx, { confirmed_at: today - DAY, sell_minor: 700, supplier_minor: 600 }); // yesterday at midnight: before this time yesterday
    if (t - today < DAY - MIN) await booking(ctx, { confirmed_at: today - 1000, sell_minor: 300, supplier_minor: 300 }); // yesterday, later than now
    await booking(ctx, { confirmed_at: today - 8 * DAY, sell_minor: 40, supplier_minor: 40 });
    await booking(ctx, { confirmed_at: today - 40 * DAY, sell_minor: 5, supplier_minor: 5 });
    await booking(ctx, { confirmed_at: today - 70 * DAY, sell_minor: 9999 });
    await booking(ctx, { confirmed_at: t, sell_minor: 7, supplier_minor: 7, currency: 'SAR', supplier_currency: 'SAR' });
    await booking(ctx, { confirmed_at: t, sell_minor: 123456, test_mode: 1 });
    await booking(ctx, { created_at: t, status: 'failed' });
    const d = await look(), gbp = d.sales[0];
    expect(d.mode).toBe('live'); expect(d.sales.map((s: any) => s.currency)).toEqual(['GBP', 'SAR']);
    expect(gbp).toMatchObject({ today: [2, 51000], yesterday: [1, 700], week: [4, 52000], weekBefore: [1, 40], month: [5, 52040], monthBefore: [1, 5], margin: 5200, refunded: 0 });
    expect(gbp.days).toHaveLength(30); expect(gbp.days[29]).toBe(51000); expect(gbp.days[28]).toBe(1000); expect(gbp.days[21]).toBe(40); expect(gbp.counts[29]).toBe(2);
    expect(gbp.trend).toHaveLength(60);
    expect(gbp.trend[59]).toMatchObject({ sales: 51000, count: 2, margin: 5100, flights: 2, hotels: 0, tours: 0 });
    expect(gbp.trend[19].sales).toBe(5);
    expect(gbp.trend.slice(30).map((x: any) => x.sales)).toEqual(gbp.days);
    // the same numbers as in the sales report
    const day = (x: number) => new Date(x).toISOString().slice(0, 10);
    const report = (await call('GET', `/api/admin/sales/summary?from=${day(today - 29 * DAY)}&to=${day(today)}`)).json;
    expect(report.totals.find((x: any) => x.currency === 'GBP')).toMatchObject({ bookings: gbp.month[0], sales: gbp.month[1], margin: gbp.margin });
    const test = await look('fresh=1&mode=test');
    expect(test).toMatchObject({ mode: 'test', modes: { test: 1 } }); expect(test.sales[0].today).toEqual([1, 123456]);
  });

  it('shows test bookings while there are no real ones', async () => {
    await booking(ctx, { test_mode: 1 });
    expect((await look()).mode).toBe('test');
    expect((await look('fresh=1&mode=live')).mode).toBe('live');
    await booking(ctx, {});
    expect((await look()).mode).toBe('live');
  });

  it('lists what waits for the team, and leaves out what does not', async () => {
    const t = now();
    expect((await look()).todo).toEqual([]);
    await booking(ctx, { status: 'awaiting_payment', pay_mode: 'team' }); await booking(ctx, { status: 'awaiting_payment', pay_mode: 'own' });
    await booking(ctx, { status: 'needs_attention' });
    await booking(ctx, { status: 'booking', updated_at: t - 2 * HOUR }); await booking(ctx, { status: 'booking', updated_at: t - MIN });
    await booking(ctx, { status: 'booking', category: 'tours', supplier_order_id: 'v1', updated_at: t - 9 * HOUR }); // its operator has three days
    await booking(ctx, { status: 'needs_attention', test_mode: 1 });
    await ctx.db.run("INSERT INTO visa_requests(id,reference,service_id,service_name,name,phone,created_at) VALUES('v','V1','s','S','N','1',?)", t);
    expect((await look()).todo.map((x: any) => [x.id, x.n, x.level])).toEqual([['attention', 1, 'bad'], ['stalled', 1, 'warn'], ['requests', 1, 'warn'], ['visa', 1, 'warn']]);
    // each of them leads to a list that has them
    const list = (await call('GET', '/api/admin/bookings?status=requested')).json.bookings;
    expect(list).toHaveLength(1);
  });

  it('tells the menu how many things wait, for test bookings only while there are no real ones', async () => {
    const light = async () => { ctx.cache = new MemoryCache(); return (await call('GET', '/api/admin/overview/light', undefined, viewer)).json; };
    expect(await light()).toMatchObject({ mode: 'live', todo: [], errors: 0 });
    await booking(ctx, { status: 'awaiting_payment', pay_mode: 'team', test_mode: 1 });
    expect(await light()).toMatchObject({ mode: 'test', todo: [{ id: 'requests', n: 1 }] });
    await booking(ctx, {});
    expect(await light()).toMatchObject({ mode: 'live', todo: [] });
  });

  it('finds bookings and customers by what the team knows of them', async () => {
    await ctx.db.run('DELETE FROM crm_contacts');
    const a = await booking(ctx, { ref: 'GLAAA111', lead_name: 'Sample 100% Person', email: 'one@example.com', supplier_ref: 'PNR777', status: 'awaiting_payment', pay_mode: 'team', created_at: now() - DAY });
    const b = await booking(ctx, { ref: 'GLBBB222', lead_name: 'Other Name', email: 'two@example.com' });
    for (const [id, name, phone] of [['c1', 'Sample Contact', '+44 7000 900 123'], ['c2', 'Other_Contact', '+966 500 000 001']]) await ctx.db.run('INSERT INTO crm_contacts(id,name,email,phone,phone_key,source,created_at,updated_at,last_activity_at) VALUES(?,?,?,?,?,?,1,1,?)', id, name, `${id}@example.com`, phone, phone.replace(/\D/g, ''), 'manual', id === 'c1' ? 2 : 1);
    const find = async (q: string) => { const r = (await call('GET', `/api/admin/find?${new URLSearchParams({ q })}`)).json; return [r.bookings.map((x: any) => x.id), r.contacts.map((x: any) => x.id)]; };
    expect(await find('glaaa')).toEqual([[a], []]);
    expect(await find('pnr777')).toEqual([[a], []]);
    expect(await find('  Sample ')).toEqual([[a], ['c1']]);
    expect(await find('example.com')).toEqual([[b, a], ['c1', 'c2']]); // the newest first
    for (const number of ['+44 7000 900 123', '0044 7000900123', '07000 900-123', '900 123']) expect(await find(number), number).toEqual([[], ['c1']]);
    expect(await find('100%')).toEqual([[a], []]); expect(await find('%%')).toEqual([[], []]); expect(await find('r_C')).toEqual([[], ['c2']]); // no wildcards
    expect(await find('a')).toEqual([[], []]); expect(await find("' OR 1=1 --")).toEqual([[], []]);
    expect((await call('GET', '/api/admin/find?q=GLAAA111', undefined, viewer)).json.bookings[0]).toEqual({ id: a, ref: 'GLAAA111', status: 'requested', category: 'flights', summary: expect.any(String), lead_name: 'Sample 100% Person', test_mode: 0 });
  });

  it('counts visitors, searches and calls to suppliers', async () => {
    const t = now(), today = Math.floor(t / DAY) * DAY;
    const visit = (who: string, at: number) => ctx.db.run("INSERT INTO visits(created_at,kind,ip) VALUES(?,'page',?)", at, who);
    await visit('a', t); await visit('a', t - 1); await visit('b', today); await visit('c', today - DAY);
    const search = (at: number, results: number, ms = 1000) => ctx.db.run("INSERT INTO searches(id,category,params,result_count,duration_ms,created_at) VALUES(?,'flights','x',?,?,?)", `s${++n}`, results, ms, at);
    await search(t, 5, 1000); await search(t, 0, 3000); await search(today - DAY, 3);
    await ctx.db.run("DELETE FROM connectors WHERE id='duffel_main'"); await duffel(ctx);
    for (const [status, ms, error] of [[200, 100, null], [500, 5000, null], [null, 900, 'timeout']] as const) await ctx.db.run("INSERT INTO provider_logs(connector_id,status,duration_ms,error,created_at) VALUES('duffel_main',?,?,?,?)", status, ms, error, t);
    const d = await look();
    expect(d.traffic).toMatchObject({ visitors: [2, 1], searches: [2, 1], noResults: 1, searchMs: 2000, week: { visitors: 3, searches: 3 } });
    expect(d.traffic.hours[23]).toBe(2);
    expect(d.suppliers.find((s: any) => s.id === 'duffel_main')).toMatchObject({ calls: 3, errors: 2, ms: 2000, slow: 1, href: '/connectors/duffel_main' });
    await ctx.db.run("UPDATE connectors SET enabled=0 WHERE id='duffel_main'");
  });

  it('is kept for a few seconds, and a viewer never gets what is kept for a manager', async () => {
    expect((await look('')).activity.length).toBeGreaterThan(0);
    expect((await look('', viewer)).activity).toEqual([]);
    await booking(ctx, {});
    expect((await look('')).bookings).toEqual([]); // kept
    expect((await look()).bookings).toHaveLength(1);
  });

  it('keeps errors open until somebody with the right to do so marks them as solved', async () => {
    report(ctx, 'Search', new Error('first')); await settle();
    const seen = now(); await new Promise((r) => setTimeout(r, 5));
    report(ctx, 'Search', new Error('second')); await recordProblem(ctx, { source: 'website', place: '/en/', message: 'x is null' });
    await settle();
    const d = await look();
    expect(d.errors).toMatchObject({ open: 2, today: 2, website: 1 }); expect(d.errors.hours[23]).toBe(3); expect(d.errors.latest).toHaveLength(3);
    expect((await call('GET', '/api/admin/overview/light')).json).toMatchObject({ errors: 2 });
    const mine = (await call('GET', '/api/admin/errors')).json, theirs = (await call('GET', '/api/admin/errors', undefined, viewer)).json;
    expect(mine.counts).toEqual({ server: 2, website: 1 }); expect(mine.errors[0]).toHaveProperty('detail'); expect(theirs.errors[0]).not.toHaveProperty('detail');
    const second = mine.errors.find((e: any) => e.message === 'second').id;
    expect((await call('PUT', `/api/admin/errors/${second}`, { solved: true }, viewer)).status).toBe(403);
    expect((await call('POST', '/api/admin/errors/solve-all', { until: now() }, viewer)).status).toBe(403);
    expect((await call('PUT', `/api/admin/errors/${second}`, { solved: true }, { ...owner, csrf: 'x' })).status).toBe(403);
    expect((await call('PUT', '/api/admin/errors/nope', { solved: true })).status).toBe(404);
    expect((await call('POST', '/api/admin/errors/solve-all', { until: seen })).json).toEqual({ solved: 1 }); // "second" came later
    expect((await call('PUT', `/api/admin/errors/${second}`, { solved: true })).status).toBe(200);
    expect((await call('GET', '/api/admin/errors?source=server')).json.errors).toEqual([]);
    expect((await call('GET', '/api/admin/errors?show=solved')).json.errors.map((e: any) => [e.message, e.solved_by]).sort()).toEqual([['first', 'owner@trypora.example'], ['second', 'owner@trypora.example']]);
    expect((await call('PUT', `/api/admin/errors/${second}`, { solved: false })).status).toBe(200);
    expect((await look()).errors.open).toBe(1);
  });

  it('shows older errors page by page, and none is left out when two came in the same moment', async () => {
    for (let i = 0; i < 53; i++) await ctx.db.run("INSERT INTO app_errors(id,source,place,message,first_at,last_at) VALUES(?,'server','p','m',1,?)", `er${String(i).padStart(3, '0')}`, i < 47 || i > 51 ? 9000 - i : 5000);
    const first = (await call('GET', '/api/admin/errors')).json, last = first.errors[49];
    expect([first.errors.length, first.more, last.last_at]).toEqual([50, true, 5000]);
    const next = (await call('GET', `/api/admin/errors?before=${last.last_at}.${last.id}`)).json;
    expect(next.more).toBe(false); expect(new Set([...first.errors, ...next.errors].map((e: any) => e.id)).size).toBe(53);
    for (const wrong of ['5000', '5000.', 'x.er1', "1.er1' OR 1"]) expect((await call('GET', `/api/admin/errors?before=${encodeURIComponent(wrong)}`)).status, wrong).toBe(400);
  });

  it('does not keep somebody signed in only because the page refreshes itself', async () => {
    const seen = async () => (await ctx.db.first<{ s: number }>('SELECT MAX(last_seen_at) AS s FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.email LIKE \'viewer%\''))!.s;
    const old = now() - 90 * MIN;
    await ctx.db.run('UPDATE sessions SET last_seen_at=? WHERE user_id=(SELECT id FROM users WHERE email LIKE \'viewer%\')', old);
    expect((await call('GET', '/api/admin/overview', undefined, viewer, { 'x-background': '1' })).status).toBe(200);
    expect(await seen()).toBe(old);
    await call('GET', '/api/admin/overview', undefined, viewer);
    expect(await seen()).toBeGreaterThan(old);
  });

  it('reports an error in a request by its route, never by its address', async () => {
    const first = ctx.db.first.bind(ctx.db);
    ctx.db.first = (async (sql: string, ...p: unknown[]) => { if (/FROM bookings WHERE id=/.test(sql)) throw new Error('disk I/O error'); return first(sql, ...p); }) as typeof ctx.db.first;
    const r = await call('GET', '/api/admin/bookings/bk-secret-reference');
    ctx.db.first = first as typeof ctx.db.first;
    expect(r.status).toBe(500); expect(r.json).toEqual({ error: 'Internal error' });
    expect((await errorsOf(ctx)).map((e) => e.place)).toEqual(['GET /api/admin/bookings/:id']);
  });
});

describe('errors of the website', () => {
  const ctx = make(), app = createApp(() => ctx);
  const send = async (body: unknown, o: { ip?: string; ua?: string } = {}) => {
    const r = await app.request('/api/oops', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': o.ua ?? 'Mozilla/5.0 Chrome/140 Safari/537', 'cf-connecting-ip': o.ip ?? `203.0.113.${++n % 250}` }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    await settle(); return r.status;
  };
  const ok = { page: '/en/search/', message: 'Cannot read properties of null (reading \'x\')', at: '/_astro/results.abc123.js:1:2345' };

  it('takes our own scripts\' errors, and nothing that only looks like one', async () => {
    expect(await send(ok)).toBe(204);
    for (const bad of [{}, 'nope', { ...ok, extra: 1 }, { ...ok, page: '/x?email=a@b.c' }, { ...ok, page: 'https://evil.example/' }, { ...ok, at: 'https://evil.example/a.js' }, { ...ok, at: 'chrome-extension://x/a.js' }, { ...ok, message: 'x'.repeat(301) }, { ...ok, message: '' }]) expect(await send(bad)).toBe(204);
    expect(await send(ok, { ua: 'Googlebot/2.1' })).toBe(204);
    const all = await errorsOf(ctx);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ source: 'website', place: '/en/search/', detail: ok.at, count: 1 });
    expect(JSON.stringify(all)).not.toContain('203.0.113');
  });

  it('cannot be flooded, by one visitor or by many', async () => {
    await ctx.db.run('DELETE FROM app_errors'); await ctx.db.run('DELETE FROM rate_counters');
    for (let i = 0; i < 12; i++) await send(ok, { ip: '203.0.113.7' });
    expect((await errorsOf(ctx))[0].count).toBe(6);
    vi.useFakeTimers({ now: Date.now() + 60 * MIN, toFake: ['Date'] });
    try {
      let k = 0;
      for (let i = 0; i < 260; i++) { if (i % 100 === 0) vi.setSystemTime(Date.now() + 2 * HOUR); await recordProblem(ctx, { source: 'website', place: '/', message: `made up ${String.fromCharCode(97 + (k % 26))}${String.fromCharCode(97 + (Math.floor(k++ / 26) % 26))}` }); }
      expect((await ctx.db.first<any>("SELECT COUNT(*) AS n FROM app_errors WHERE source='website'")).n).toBeLessThanOrEqual(200);
      await recordProblem(ctx, { source: 'server', place: 'Search', message: 'a real one' });
    } finally { vi.useRealTimers(); }
    expect((await errorsOf(ctx)).filter((e) => e.source === 'server')).toHaveLength(1);
  });
});
