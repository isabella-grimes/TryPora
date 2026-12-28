/** Backups to Cloudflare R2: the locked file, the signed requests, one backup from start to end, and the admin side of it. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NodeDb } from '../dev/node-db';
import { backupEngine } from '../server/backup/engine';
import { keyName, lock, lockKeysOf, newRecoveryKey, open, withRecoveryKey } from '../server/backup/box';
import { copiesIn, copyName, inspect, makeBackup, type Job } from '../server/backup/job';
import { sign } from '../server/backup/r2';
import { createApp, scheduled } from '../src/app';
import { backupDue, getBackupState, readAddress } from '../src/backups';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { fakeR2, R2, R2_ADDRESS } from './fake-r2';

const dir = mkdtempSync(join(tmpdir(), 'gl-backup-')), file = join(dir, 'live.sqlite');
const db = new NodeDb(file);
db.raw.exec('PRAGMA journal_mode = WAL');
const ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64'), DAY = 86400_000;
let r2: Awaited<ReturnType<typeof fakeR2>>;
beforeAll(async () => { r2 = await fakeR2(); });
afterAll(async () => { await r2.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { r2.files.clear(); r2.asked.length = 0; Object.assign(r2.mode, { fail: 0, corrupt: false, readOnly: false, locked: new Set() }); });

const recovery = newRecoveryKey(), keys = lockKeysOf(recovery);
const job = (o: Partial<Job> = {}): Job => ({ file, tmp: join(dir, 'tmp'), place: r2.place, keys, encryptionKey: ENCRYPTION_KEY, site: 'https://gracelinktravel.com', keepDays: 30, ...o });
async function* pieces(b: Uint8Array, n: number) { for (let i = 0; i < b.length; i += n) yield b.subarray(i, i + n); }
const CONTENTS = { at: '2026-12-27T02:00:00.000Z', site: 'https://a.example', encryptionKey: ENCRYPTION_KEY, counts: {} };
const shaOf = async (b: Uint8Array) => Buffer.from(await crypto.subtle.digest('SHA-256', b as BufferSource)).toString('hex');

describe('the locked file', () => {
  const plain = join(dir, 'plain'), text = Buffer.from('passport 123456789 '.repeat(9000));
  const sealed = async (name: string, k = keys) => {
    writeFileSync(plain, text); rmSync(join(dir, name), { force: true });
    await lock(plain, join(dir, name), k, { ...CONTENTS, bytes: text.length, sha256: await shaOf(text) });
    return readFileSync(join(dir, name));
  };

  it('opens with the recovery key, however it is typed and however the bytes arrive', async () => {
    const b = await sealed('a');
    expect(b.includes('passport')).toBe(false);
    expect(b.includes(ENCRYPTION_KEY)).toBe(false);
    for (const [typed, size] of [[recovery, 50], [recovery.toLowerCase().replace(/-/g, ' '), 7], [recovery.replace(/O/g, '0').replace(/I/g, '1').replace(/B/g, '8'), 65536]] as const) {
      const c = await open(pieces(b, size), withRecoveryKey(typed), join(dir, 'out'));
      expect(c.encryptionKey).toBe(ENCRYPTION_KEY);
      expect(readFileSync(join(dir, 'out')).equals(text)).toBe(true);
    }
  });

  it('does not open with another key, and says which one is needed', async () => {
    const other = newRecoveryKey();
    await expect(open(pieces(await sealed('b'), 999), withRecoveryKey(other))).rejects.toThrow(`opens with the recovery key ${keyName(keys.publicKey)}. The key you entered is ${keyName(lockKeysOf(other).publicKey)}`);
    for (const bad of ['', 'ABCD', recovery + 'A', recovery.slice(1) + '9']) expect(() => withRecoveryKey(bad)).toThrow('This is not a recovery key');
  });

  it('notices one changed bit anywhere, a cut end and an added end', async () => {
    const b = await sealed('c'), end = b.indexOf('\n', 20) + 1;
    for (const at of [0, 5, 25, end - 3, end, end + 40, b.length - 17, b.length - 1]) {
      const x = Buffer.from(b); x[at] ^= 4;
      await expect(open(pieces(x, 4096), withRecoveryKey(recovery)), `byte ${at}`).rejects.toThrow(/damaged|not a GraceLink backup|opens with the recovery key/);
    }
    for (const x of [b.subarray(0, -1), b.subarray(0, end + 3), b.subarray(0, 10), Buffer.concat([b, Buffer.from('x')]), Buffer.alloc(0)]) await expect(open(pieces(x, 4096), withRecoveryKey(recovery))).rejects.toThrow('damaged');
  });

  it('does not open a file that somebody else made with the public key', async () => {
    // the public key stands in every backup; the writer key does not
    const forged = await sealed('d', { publicKey: keys.publicKey, writerKey: lockKeysOf(newRecoveryKey()).writerKey });
    await expect(open(pieces(forged, 4096), withRecoveryKey(recovery))).rejects.toThrow('damaged');
  });

  it('never uses the same file key twice', async () => {
    const [a, b] = [await sealed('e'), await sealed('f')];
    expect(a.subarray(-600).equals(b.subarray(-600))).toBe(false);
  });
});

describe('the requests to R2', () => {
  it("signs like Amazon's published examples", () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const k = { id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, at = new Date('2013-05-24T00:00:00Z'), none = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const s = (m: string, path: string, h: Record<string, string>, body = none) => sign(k, m, new URL('https://examplebucket.s3.amazonaws.com' + path), h, body, at, 'us-east-1').authorization.split('Signature=')[1];
    expect(s('GET', '/test.txt', { range: 'bytes=0-9' })).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    expect(s('PUT', '/test%24file.text', { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072')).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
    expect(s('GET', '/?lifecycle', {})).toBe('fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
    expect(s('GET', '/?max-keys=2&prefix=J', {})).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });

  it('only ever calls an address of Cloudflare R2', () => {
    const base = `https://${R2.account}`;
    expect(readAddress(`${base}.r2.cloudflarestorage.com`)).toMatchObject({ bucket: 'gracelink-backups' });
    expect(readAddress(` ${base}.eu.r2.cloudflarestorage.com/my-bucket/ `)).toEqual({ address: `${base}.eu.r2.cloudflarestorage.com/my-bucket`, base: `${base}.eu.r2.cloudflarestorage.com`, bucket: 'my-bucket' });
    for (const bad of ['', 'http://' + R2.account + '.r2.cloudflarestorage.com', `${base}.r2.cloudflarestorage.com.evil.example`, `${base}.r2.cloudflarestorage.com@evil.example`, `${base}.r2.cloudflarestorage.com:8443`, `${base}.r2.cloudflarestorage.com/a/../b`, `${base}.r2.cloudflarestorage.com/a?x=1`, 'https://evil.example/' + R2.account + '.r2.cloudflarestorage.com', 'https://pub-123.r2.dev', 'https://169.254.169.254/']) expect(readAddress(bad), bad).toBeNull();
  });
});

describe('one backup', () => {
  it('copies the live database, sends it locked, and what arrives can be restored', async () => {
    await db.run("INSERT INTO settings(key,value,updated_at) VALUES('only_in_the_wal','\"yes\"',1)");
    const r = await makeBackup(job());
    expect(r).toMatchObject({ copies: 1, removed: 0, counts: { bookings: 0, users: 0 } });
    expect(r.key).toMatch(new RegExp(`^backups/gracelink-\\d{8}-\\d{6}-${keyName(keys.publicKey)}\\.glbackup$`));
    expect(readdirSync(dir)).not.toContain('tmp');
    const out = join(dir, 'restored.sqlite');
    const c = await open(pieces(r2.files.get(r.key)!, 10_000), withRecoveryKey(recovery), out);
    expect(c).toMatchObject({ encryptionKey: ENCRYPTION_KEY, site: 'https://gracelinktravel.com' });
    expect(inspect(out)).toEqual(r.counts);
    const again = new NodeDb(out);
    expect(await again.first("SELECT value FROM settings WHERE key='only_in_the_wal'")).toEqual({ value: '"yes"' });
    again.raw.close();
  });

  const old = (days: number, pub = keys.publicKey) => { const k = copyName(new Date(Date.now() - days * DAY), pub); r2.files.set(k, Buffer.from('x')); return k; };

  it('deletes what is too old, never the newest three, and leaves everything else in the bucket alone', async () => {
    const gone = [old(31), old(40, lockKeysOf(newRecoveryKey()).publicKey), old(400)], stays = [old(1), old(29)];
    r2.files.set('backups/my-notes.txt', Buffer.from('mine')); r2.files.set('photo.jpg', Buffer.from('mine'));
    expect(await makeBackup(job())).toMatchObject({ copies: 3, removed: 3 });
    for (const k of gone) expect(r2.files.has(k)).toBe(false);
    for (const k of [...stays, 'backups/my-notes.txt', 'photo.jpg']) expect(r2.files.has(k)).toBe(true);
    // nothing new for months: two old ones stay
    r2.files.clear(); const kept = [old(200), old(201)], third = old(202);
    expect(await makeBackup(job())).toMatchObject({ copies: 3, removed: 1 });
    for (const k of kept) expect(r2.files.has(k)).toBe(true);
    expect(r2.files.has(third)).toBe(false);
  });

  it('takes a lock rule of the bucket as "not yet", and does not call the backup a failure when old ones stay', async () => {
    old(1); old(2); r2.mode.locked.add(old(50));
    const r = await makeBackup(job());
    expect(r).toMatchObject({ copies: 4, removed: 0 });
    expect(r.note).toBeUndefined();
  });

  it('tries again when Cloudflare stumbles, and gives up with a clear sentence', async () => {
    r2.mode.fail = 2;
    expect((await makeBackup(job(), { pause: 1 })).copies).toBe(1);
    r2.files.clear(); r2.mode.fail = 99;
    await expect(makeBackup(job(), { pause: 1 })).rejects.toThrow('Cloudflare R2 answered with an error (ServiceUnavailable)');
    r2.mode.fail = 0;
    await expect(makeBackup(job({ place: { ...r2.place, base: 'http://127.0.0.1:9' } }), { pause: 1 })).rejects.toThrow('could not be reached (ECONNREFUSED)');
    r2.asked.length = 0;
    await expect(makeBackup(job({ place: { ...r2.place, secret: 'cd'.repeat(32) } }), { pause: 1 })).rejects.toThrow('does not belong to this Access Key ID');
    expect(r2.asked).toHaveLength(1); // a wrong key does not get better by asking again
  });

  it('is only a backup when what came back is what was sent', async () => {
    const k = old(60); old(61); old(62); old(63);
    r2.mode.corrupt = true;
    await expect(makeBackup(job())).rejects.toThrow('not the one that was sent');
    expect(r2.files.has(k)).toBe(true); // and then nothing old is deleted
    expect([...r2.files.keys()]).toHaveLength(4);
  });

  it('stops before the disk is full, and before a broken database replaces good copies', async () => {
    await expect(makeBackup(job(), { free: 150_000_000 })).rejects.toThrow(/disk is too full for a backup: 150 MB are free/);
    const broken = join(dir, 'broken.sqlite');
    const b = readFileSync(join(dir, 'restored.sqlite')); b.fill(0xff, 20_000, 60_000); writeFileSync(broken, b);
    await expect(makeBackup(job({ file: broken }))).rejects.toThrow();
    expect(r2.asked).toEqual([]);
    expect(readdirSync(dir)).not.toContain('tmp');
  });

  it('lists every page, newest first', async () => {
    const all = [old(5), old(1), old(3), old(9), old(7)];
    expect((await copiesIn(r2.place)).map((c) => c.key)).toEqual([all[1], all[2], all[0], all[4], all[3]]);
  });
});

describe('when a copy is due', () => {
  const at = (s: string) => Date.parse(`2026-12-${s}:00Z`), on = { address: 'x', publicKey: 'y', keyAt: 1, on: true, keepDays: 30 };
  const last = (s: string) => ({ at: at(s) }) as any;
  it('once a day after 02:00 UTC, at once when one was missed, and hourly after a failure', () => {
    expect(backupDue(on, { last: last('26T02:05'), triedAt: at('26T02:05'), error: null }, at('27T01:55'))).toBe(false);
    expect(backupDue(on, { last: last('26T02:05'), triedAt: at('26T02:05'), error: null }, at('27T02:00'))).toBe(true);
    expect(backupDue(on, { last: last('20T02:05'), triedAt: at('20T02:05'), error: null }, at('27T01:55'))).toBe(true);
    expect(backupDue(on, { last: last('26T02:05'), triedAt: at('27T02:05'), error: 'x' }, at('27T02:30'))).toBe(false);
    expect(backupDue(on, { last: last('26T02:05'), triedAt: at('27T02:05'), error: 'x' }, at('27T03:05'))).toBe(true);
    for (const off of [{ on: false }, { address: '' }, { publicKey: '' }]) expect(backupDue({ ...on, ...off }, { last: null, triedAt: 0, error: null }, at('27T02:00'))).toBe(false);
  });
});

describe('in the admin panel', () => {
  const PASSWORD = 'correct horse battery staple', mails: any[] = [], pending: Promise<unknown>[] = [];
  const env = { ENCRYPTION_KEY, SETUP_TOKEN: 'setup-xyz', IP_HASH_SALT: 's', ENVIRONMENT: 'production', PUBLIC_SITE_URL: 'https://gracelinktravel.com', OPS_EMAIL: 'team@example.com', EMAIL_FROM: 'bookings@example.com', EMAIL: { send: async (m: any) => { mails.push(m); } } } as unknown as Env;
  let ctx: AppContext, app: ReturnType<typeof createApp>, ip = 1;
  type Who = { cookie: string; csrf: string };
  let owner: Who, manager: Who;
  const settle = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
  async function call(method: string, path: string, body?: unknown, who: Who | null = owner, wait = true) {
    const res = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${++ip % 250}`, ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) } });
    const text = await res.text();
    if (wait) await settle();
    return { status: res.status, json: text.startsWith('{') ? JSON.parse(text) : null, text, headers: res.headers };
  }
  const login = async (email: string, password: string): Promise<Who> => { const r = await call('POST', '/api/admin/login', { email, password }, null); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], csrf: r.json.csrfToken }; };
  const b = (method: string, path: string, body?: unknown, who = owner) => call(method, `/api/admin/backups/${path}`, body, who);
  const connection = { address: `${R2_ADDRESS}/gracelink-backups`, id: R2.id, secret: R2.secret };
  let key = '';

  beforeAll(async () => {
    ctx = { db, cache: new MemoryCache(), env, defer: (p) => { pending.push(p); }, isDev: false, backups: backupEngine({ file, dataDir: dir, encryptionKey: ENCRYPTION_KEY, site: 'https://gracelinktravel.com', guard: false, devBase: r2.base }) };
    app = createApp(() => ctx);
    await call('POST', '/api/admin/setup', { setupToken: 'setup-xyz', email: 'owner@gracelink.example', password: PASSWORD }, null);
    owner = await login('owner@gracelink.example', PASSWORD);
    await call('POST', '/api/admin/users', { email: 'manager@gracelink.example', role: 'manager', password: 'manager password 123' });
    manager = await login('manager@gracelink.example', 'manager password 123');
  });

  it('is for super admins only', async () => {
    for (const [m, p] of [['GET', 'state'], ['GET', 'copies'], ['PUT', 'connection'], ['DELETE', 'connection'], ['POST', 'key'], ['POST', 'key/confirm'], ['PUT', 'settings'], ['POST', 'run']]) {
      expect((await b(m, p, m === 'GET' ? undefined : {}, manager)).status, p).toBe(403);
      expect((await call(m, `/api/admin/backups/${p}`, m === 'GET' ? undefined : {}, null)).status, p).toBe(401);
    }
  });

  it('starts empty, and cannot be switched on before it is set up', async () => {
    expect((await b('GET', 'state')).json).toMatchObject({ available: true, connection: null, key: null, on: false, keepDays: 30, last: null, proven: false, twoStep: false, alerts: true });
    expect((await b('PUT', 'settings', { on: true, keepDays: 30 })).status).toBe(409);
    expect((await b('POST', 'run')).status).toBe(409);
    expect((await b('GET', 'copies')).json).toEqual({ copies: [] });
  });

  it('wants the password for the connection, and saves only keys that work', async () => {
    expect((await b('PUT', 'connection', connection)).json.error).toBe('The password is wrong');
    expect((await b('PUT', 'connection', { ...connection, password: 'nope' })).status).toBe(400);
    expect(r2.asked).toEqual([]);
    for (const [bad, why] of [[{ address: 'https://evil.example' }, /not the address/], [{ id: 'abc' }, /not an Access Key ID/], [{ secret: 'abc' }, /not a Secret Access Key/]] as const) expect((await b('PUT', 'connection', { ...connection, ...bad, password: PASSWORD })).json.error).toMatch(why);
    expect((await b('PUT', 'connection', { ...connection, secret: 'cd'.repeat(32), password: PASSWORD })).json.error).toMatch('does not belong to this Access Key ID');
    r2.mode.readOnly = true;
    expect((await b('PUT', 'connection', { ...connection, password: PASSWORD })).json.error).toMatch('needs "Object Read & Write"');
    r2.mode.readOnly = false;
    expect((await b('GET', 'state')).json).toMatchObject({ connection: null, proven: true });
    expect(mails).toHaveLength(0);

    const r = await b('PUT', 'connection', connection); // proven a moment ago, so not asked again
    expect(r.json).toMatchObject({ connection: { bucket: 'gracelink-backups', address: connection.address } });
    expect(r.text).not.toContain(R2.secret); expect(r.text).not.toContain(R2.id);
    expect([...r2.files.keys()]).toEqual([]); // the test file is gone again
    expect(mails.at(-1)).toMatchObject({ to: 'team@example.com' }); expect(mails.at(-1).text).toContain('owner@gracelink.example connected the backups');
    for (const t of ['settings', 'app_secrets', 'audit_log']) expect(JSON.stringify(await db.all(`SELECT * FROM ${t}`)), t).not.toContain(R2.secret);
  });

  it('uses a recovery key only after its owner has shown a saved copy, and does not keep it', async () => {
    const made = await b('POST', 'key');
    key = made.json.recoveryKey;
    expect(key).toMatch(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
    expect((await b('GET', 'state')).json.key).toBeNull();
    expect((await b('POST', 'key/confirm', { recoveryKey: newRecoveryKey() })).json.error).toMatch('not the key that was just made');
    expect((await b('POST', 'key/confirm', { recoveryKey: 'x' })).json.error).toMatch('not a recovery key');
    expect((await b('POST', 'key/confirm', { recoveryKey: key })).json.key.name).toBe(made.json.name);
    expect((await b('POST', 'key/confirm', { recoveryKey: key })).status).toBe(409);
    const all = JSON.stringify([await db.all('SELECT * FROM settings'), await db.all('SELECT * FROM app_secrets'), await db.all('SELECT * FROM audit_log')]);
    expect(all).not.toContain(key); expect(all).not.toContain(lockKeysOf(key).writerKey); expect(all).toContain(lockKeysOf(key).publicKey);
    expect(mails.at(-1).text).toContain('made a new recovery key'); expect(JSON.stringify(mails)).not.toContain(key);
  });

  it('makes the first copy when it is switched on, in a process of its own', async () => {
    const r = await call('PUT', '/api/admin/backups/settings', { on: true, keepDays: 30 }, owner, false);
    expect(r.json).toMatchObject({ on: true });
    expect((await call('GET', '/api/admin/backups/state', undefined, owner, false)).json.runningSince).toBeGreaterThan(0);
    expect((await call('POST', '/api/admin/backups/run', undefined, owner, false)).json.error).toBe('A backup is already running');
    await settle();
    const s = (await b('GET', 'state')).json;
    expect(s).toMatchObject({ error: null, runningSince: null, last: { copies: 1, counts: { users: 2 } } });
    expect((await b('GET', 'copies')).json.copies).toEqual([{ key: s.last.key, bytes: s.last.bytes, at: expect.any(Number), recoveryKey: keyName(lockKeysOf(key).publicKey) }]);
    const c = await open(pieces(r2.files.get(s.last.key)!, 5000), withRecoveryKey(key));
    expect(c.encryptionKey).toBe(ENCRYPTION_KEY);
  }, 30_000);

  it('runs from the nightly job when it is due, and tells the team once when it fails', async () => {
    const old = async (o: object) => { const s = await getBackupState(db); await db.run("UPDATE settings SET value=? WHERE key='_backup_state'", JSON.stringify(JSON.stringify({ ...s, triedAt: 0, last: { ...s.last, at: Date.now() - 3 * DAY }, ...o }))); };
    await scheduled(ctx); await settle();
    expect(r2.asked).toEqual([]); // there is one from a moment ago
    await old({}); mails.length = 0; r2.mode.readOnly = true;
    await scheduled(ctx); await settle();
    expect(await getBackupState(db)).toMatchObject({ error: expect.stringContaining('Object Read & Write') });
    expect(mails.map((m) => m.subject)).toEqual([expect.stringContaining('The backup did not work')]);
    expect(mails[0].text).toMatch(/last good backup is from \d\d \w{3} \d{4}/);
    await old({ error: 'x' }); await scheduled(ctx); await settle();
    expect(mails).toHaveLength(1);
    r2.mode.readOnly = false; await old({ error: 'x' });
    await scheduled(ctx); await settle();
    expect(await getBackupState(db)).toMatchObject({ error: null, last: { copies: 1 } });
  }, 60_000);

  it('makes a new copy at once after a new recovery key, because the older ones may be lost with the older key', async () => {
    const made = (await b('POST', 'key', { password: PASSWORD })).json; r2.asked.length = 0;
    const r = await call('POST', '/api/admin/backups/key/confirm', { recoveryKey: made.recoveryKey }, owner, false);
    expect(r.json.runningSince).toBeGreaterThan(0);
    await settle();
    expect((await getBackupState(db)).last?.key).toContain(`-${made.name}.glbackup`);
    // the same connection again: there is a copy from a moment ago, so no other one
    r2.asked.length = 0;
    expect((await b('PUT', 'connection', connection)).json.runningSince).toBeNull();
    expect(r2.asked.filter((a) => a.startsWith('PUT backups/'))).toEqual([]);
  }, 30_000);

  it('asks for the password again after ten minutes and in every other session', async () => {
    const other = await login('owner@gracelink.example', PASSWORD);
    expect((await b('GET', 'state', undefined, other)).json.proven).toBe(false);
    expect((await b('POST', 'key', {}, other)).json.error).toBe('The password is wrong');
    expect((await b('PUT', 'connection', connection, other)).json.error).toBe('The password is wrong');
  });

  it('keeps 14 to 90 days, and stops when it is disconnected', async () => {
    for (const keepDays of [13, 91, 20.5, 'x']) expect((await b('PUT', 'settings', { on: true, keepDays })).status).toBe(400);
    expect((await b('PUT', 'settings', { on: true, keepDays: 14 })).json).toMatchObject({ on: true, keepDays: 14, runningSince: null });
    mails.length = 0;
    expect((await b('DELETE', 'connection')).json).toMatchObject({ on: false, connection: null });
    expect(mails[0].text).toContain('No new copies are made');
    expect(await db.first("SELECT 1 FROM app_secrets WHERE name LIKE 'r2_%'")).toBeNull();
  });

  it('says so where there is no own server', async () => {
    const e = ctx.backups; ctx.backups = undefined;
    expect((await b('GET', 'state')).json).toMatchObject({ available: false });
    expect((await b('PUT', 'connection', connection)).status).toBe(409);
    ctx.backups = e;
  });
});
