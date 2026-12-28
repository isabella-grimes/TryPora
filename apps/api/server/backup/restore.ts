/**
 * Brings a backup back. Runs in the api image on the server only, step by step, from deploy/server/restore.sh:
 *
 *   fetch   asks which copy and for the recovery key, opens and checks it next to the live database, shows both, and
 *           goes on only after a clear yes. The website keeps running and nothing is replaced yet.
 *   swap    (the API is stopped) the copy becomes the database; the old one is kept
 *   undo    puts the old one back
 *   done    removes what is left of all this
 *
 * restore.sh changes ENCRYPTION_KEY in .env: this process cannot see that file.
 */
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { Writable } from 'node:stream';
import { setGlobalDispatcher } from 'undici';
import { getBackupSetup, placeOf, readAddress, type Copy, type R2Place } from '../../src/backups';
import type { AppContext, Env } from '../../src/platform';
import { decryptSecret } from '../../src/security';
import { NodeDb } from '../../dev/node-db';
import { outbound } from '../outbound';
import { BackupError, open, withRecoveryKey } from './box';
import { copiesIn, inspect, needRoom } from './job';
import { get } from './r2';

const DATA = process.env.DATA_DIR || '/data';
const LIVE = join(DATA, 'gracelink.sqlite');
const DIR = join(DATA, 'restore');
const at = (name: string) => join(DIR, name);
/** what a database consists of on disk */
const PARTS = ['', '-wal', '-shm'];

// ---------- questions ----------
const terminal = process.stdin.isTTY === true;
let quiet = false, over = false;
const screen = new Writable({ write(b, _enc, done) { if (!quiet) process.stdout.write(b); done(); } });
const rl = createInterface({ input: process.stdin, output: screen, terminal });
const waiting: ((line: string | null) => void)[] = [], typed: string[] = [];
rl.on('line', (l) => { const w = waiting.shift(); if (w) w(l); else typed.push(l); });
rl.on('close', () => { over = true; waiting.splice(0).forEach((w) => w(null)); });
async function ask(question: string, o: { secret?: boolean } = {}): Promise<string> {
  // A piped recovery session can have already delivered its answers and closed readline.
  // Print the prompt without touching a closed interface; consume the buffered lines below.
  if (!terminal || over) process.stdout.write(question);
  else { rl.setPrompt(question); rl.prompt(); }
  quiet = !!o.secret;
  const line = typed.length ? typed.shift()! : over ? null : await new Promise<string | null>((r) => waiting.push(r));
  quiet = false;
  if (o.secret || !terminal) process.stdout.write('\n');
  if (line === null) throw new BackupError('Stopped');
  return line.trim();
}

const when = (ms: number) => new Date(ms).toUTCString().slice(5, 22) + ' UTC';
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

// ---------- where the copy comes from ----------
/** local development and tests only, as in server/node.ts */
const DEV_BASE = process.env.ENVIRONMENT === 'development' ? process.env.DEV_R2_BASE : undefined;
/** The connection saved in this server's own database, when there is one and it can still be read. */
async function savedPlace(): Promise<R2Place | null> {
  if (!existsSync(LIVE)) return null;
  const raw = new DatabaseSync(LIVE);
  try {
    raw.exec('PRAGMA busy_timeout = 5000');
    const db = { first: async (q: string, ...p: any[]) => raw.prepare(q).get(...p) ?? null } as unknown as AppContext['db'];
    return await placeOf({ db, env: process.env as unknown as Env } as AppContext, await getBackupSetup(db));
  } catch { return null; } finally { raw.close(); }
}
async function askPlace(): Promise<R2Place> {
  console.log('\nThis server is not connected to your backups yet. The three values are on Cloudflare\'s R2 pages (README, "Backups").');
  const a = readAddress(await ask('Address of the bucket (S3 API): '));
  if (!a) throw new BackupError('This is not the address of an R2 bucket');
  const id = await ask('Access Key ID: '), secret = await ask('Secret Access Key (not shown while you paste it): ', { secret: true });
  return { base: a.base, bucket: a.bucket, id, secret };
}
async function choose(place: R2Place): Promise<Copy> {
  const copies = await copiesIn(place, AbortSignal.timeout(30_000));
  if (!copies.length) throw new BackupError(`There is no backup in the bucket ${place.bucket}`);
  console.log('');
  copies.slice(0, 40).forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}  ${when(c.at)}  ${size(c.bytes).padStart(9)}  recovery key ${c.recoveryKey}`));
  console.log('');
  const n = (await ask('Which one? Press Enter for the newest, or type its number: ')) || '1';
  const c = /^\d+$/.test(n) ? copies[Number(n) - 1] : undefined;
  if (!c) throw new BackupError('There is no copy with that number');
  return c;
}
/** Three tries: it is long. */
async function openWithKey(source: () => Promise<AsyncIterable<Uint8Array>>) {
  for (let left = 2; ; left--) {
    try {
      const key = withRecoveryKey(await ask('Recovery key (not shown while you type it): ', { secret: true }));
      console.log('Opening and checking the copy...');
      return await open(await source(), key, at('new.sqlite'));
    } catch (e) {
      if (!(e instanceof BackupError) || !left || !/recovery key/.test(e.message)) throw e;
      console.log(`${e.message}. Try again.`);
    }
  }
}

// ---------- checks ----------
const migrations = () => new Set(readdirSync(join(import.meta.dirname, '..', '..', 'migrations')).filter((f) => f.endsWith('.sql')));
function newerThanThisCode(file: string): boolean {
  const db = new DatabaseSync(file, { readOnly: true }), known = migrations();
  try { return (db.prepare('SELECT name FROM _dev_migrations').all() as { name: string }[]).some((m) => !known.has(m.name)); } finally { db.close(); }
}
/** Can the saved keys in this database be read with this ENCRYPTION_KEY? Null when it holds none. */
async function keyFits(file: string, key: string): Promise<boolean | null> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const r = db.prepare('SELECT name, ciphertext FROM app_secrets ORDER BY updated_at DESC LIMIT 1').get() as { name: string; ciphertext: string } | undefined;
    if (r) return await decryptSecret(r.ciphertext, key, `app:${r.name}`).then(() => true, () => false);
    return null;
  } finally { db.close(); }
}
function prepare(file: string, elsewhere: boolean) {
  const db = new DatabaseSync(file);
  try {
    // people who were signed in when the copy was made, or signed out since, have to sign in again
    db.exec('PRAGMA journal_mode = DELETE; DELETE FROM sessions; DELETE FROM login_challenges;');
    // a second server must not send its own copies between those of the first one, and delete the old ones there
    const r = elsewhere && db.prepare("SELECT value FROM settings WHERE key='_backup_setup'").get() as { value: string } | undefined;
    if (r) db.prepare("UPDATE settings SET value=? WHERE key='_backup_setup'").run(JSON.stringify(JSON.stringify({ ...JSON.parse(JSON.parse(r.value)), on: false })));
  } finally { db.close(); }
}
const line = (c: Record<string, number>) => `${c.bookings} bookings, ${c.invoices} invoices, ${c.payments} payments, ${c.users} admins`;

// ---------- steps ----------
async function fetchCopy() {
  if (!process.env.ENCRYPTION_KEY) throw new BackupError('This server has no ENCRYPTION_KEY. Run install.sh first');
  const upload = at('upload');
  const given = existsSync(upload);
  if (existsSync(DIR)) for (const f of readdirSync(DIR)) if (f !== 'upload') rmSync(at(f), { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  let from: string, key = process.env.ENCRYPTION_KEY, elsewhere = false;
  const start = given ? await new Promise<string>((r, no) => createReadStream(upload, { end: 15 }).on('data', (b) => r(b.toString('latin1'))).on('error', no).on('end', () => r(''))) : '';
  if (given) needRoom(DIR, statSync(upload).size, 'this copy');
  if (start.startsWith('SQLite format 3')) {
    copyFileSync(upload, at('new.sqlite'));
    from = 'the file you gave';
  } else {
    let source: () => Promise<AsyncIterable<Uint8Array>>;
    if (given) source = async () => createReadStream(upload);
    else {
      if (!DEV_BASE) setGlobalDispatcher(outbound().agent);
      const place = { ...((await savedPlace()) ?? (await askPlace())), ...(DEV_BASE ? { base: DEV_BASE } : {}) }, copy = await choose(place);
      needRoom(DIR, copy.bytes, 'this copy');
      source = () => get(place, copy.key);
    }
    const c = await openWithKey(source);
    from = `${when(Date.parse(c.at))}${c.site ? `, ${c.site}` : ''}`;
    key = c.encryptionKey;
    elsewhere = c.site !== process.env.PUBLIC_SITE_URL;
  }
  const inside = inspect(at('new.sqlite'));
  if (newerThanThisCode(at('new.sqlite'))) throw new BackupError('This copy comes from a newer version of GraceLink. Update this server first: ./deploy.sh');
  const fits = await keyFits(at('new.sqlite'), key);
  prepare(at('new.sqlite'), elsewhere);
  if (key !== process.env.ENCRYPTION_KEY) writeFileSync(at('encryption-key'), key, { mode: 0o600 });

  console.log(`\nThe copy (${from}):\n  ${line(inside)}`);
  let now = 'nothing yet';
  if (existsSync(LIVE)) try { now = line(inspect(LIVE)); } catch { now = 'a database that is damaged'; }
  console.log(`On this server now:\n  ${now}`);
  if (fits === false) console.log('\nNOTE: the API keys in this copy were saved with another ENCRYPTION_KEY than the one in .env.\nThey and the passengers\' details cannot be read until the old key is back in .env.');
  if (elsewhere) console.log('\nNOTE: this copy comes from another web address. Its nightly backup is switched off here, so that the two\nservers do not mix their copies. You can switch it on under Backups in the admin panel.');
  console.log('\nThe copy replaces everything on this server: bookings, customers, invoices, settings and admins.\nWhat is here now is kept in a file, so that you can go back.');
  if ((await ask('Type RESTORE to go on: ')) !== 'RESTORE') throw new BackupError('Stopped. Nothing was changed');
}

function swap() {
  if (!existsSync(at('new.sqlite'))) throw new BackupError('There is no copy to put in place');
  if (existsSync(LIVE)) {
    // so that the old database is one complete file; one that is damaged is kept as it is
    try { const db = new DatabaseSync(LIVE); try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { db.close(); } } catch { /* kept with its -wal file */ }
    for (const p of PARTS) if (existsSync(LIVE + p)) renameSync(LIVE + p, at('before.sqlite') + p);
  }
  renameSync(at('new.sqlite'), LIVE);
}
function undo() {
  if (existsSync(at('new.sqlite')) || !existsSync(DIR)) return; // not swapped
  for (const p of PARTS) rmSync(LIVE + p, { force: true });
  for (const p of PARTS) if (existsSync(at('before.sqlite') + p)) renameSync(at('before.sqlite') + p, LIVE + p);
}

const steps: Record<string, () => void | Promise<void>> = { fetch: fetchCopy, swap, undo, done: () => rmSync(DIR, { recursive: true, force: true }) };
const step = steps[process.argv[2] ?? ''];
let code = 0;
try {
  if (!step) throw new BackupError('Use deploy/server/restore.sh');
  await step();
} catch (e) {
  console.error(e instanceof BackupError ? `\n${e.message}.` : e);
  if (process.argv[2] === 'fetch') rmSync(DIR, { recursive: true, force: true });
  code = 1;
}
rl.close();
process.exit(code);
