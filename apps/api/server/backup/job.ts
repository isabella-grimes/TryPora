/**
 * One backup from start to end: copy the live database, check the copy, lock it, send it to R2, read it back from there
 * and open it again, then delete the copies that are too old. Runs in a process of its own (child.ts), so that the
 * website does not wait while a large database is copied and packed.
 */
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, rmSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupResult, Copy, R2Place } from '../../src/backups';
import { BackupError, keyName, lock, open, type LockKeys } from './box';
import { get, list, put, R2Error, remove } from './r2';

export interface Job { file: string; tmp: string; place: R2Place; keys: LockKeys; encryptionKey: string; site: string; keepDays: number }

const FOLDER = 'backups/';
/** Even when nothing new arrived for months, this many copies stay. */
const ALWAYS_KEEP = 3;
const TOTAL_MS = 55 * 60_000;

/** backups/gracelink-20261227-024112-K7Q4.glbackup */
export const copyName = (at: Date, pub: string) => `${FOLDER}gracelink-${at.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}-${keyName(pub)}.glbackup`;
export async function copiesIn(place: R2Place, signal?: AbortSignal): Promise<Copy[]> {
  const out: Copy[] = [];
  for (const o of await list(place, FOLDER, signal)) {
    const m = /^backups\/gracelink-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-([A-Z2-7]{4})\.glbackup$/.exec(o.key);
    if (m) out.push({ key: o.key, bytes: o.bytes, at: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), recoveryKey: m[7] });
  }
  return out.sort((a, b) => b.at - a.at);
}

const ESSENTIAL = ['bookings', 'invoices', 'journal_entries', 'payments', 'users'];
/** A database that is whole, with the tables that matter. Returns how much is in it. */
export function inspect(file: string): Record<string, number> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) throw new Error('integrity');
    return Object.fromEntries(ESSENTIAL.map((t) => [t, Number((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n)]));
  } catch { throw new BackupError('The database did not pass its own check. Do not restart anything, and ask for help'); } finally { db.close(); }
}

async function sha256Of(file: string) {
  const h = createHash('sha256');
  for await (const b of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(b);
  return h.digest('hex');
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const freeOn = (dir: string) => { const f = statfsSync(dir); return f.bavail * f.bsize; };
/** A full disk would stop the website itself, so it is never filled up. */
export function needRoom(dir: string, bytes: number, what: string, free = freeOn(dir)) {
  const need = bytes * 2 + 200_000_000;
  if (free < need) throw new BackupError(`The server's disk is too full for ${what}: ${Math.round(free / 1e6)} MB are free, ${Math.round(need / 1e6)} MB are needed`);
}

export async function makeBackup(job: Job, o: { free?: number; pause?: number } = {}): Promise<BackupResult> {
  const started = Date.now(), signal = AbortSignal.timeout(TOTAL_MS);
  rmSync(job.tmp, { recursive: true, force: true });
  mkdirSync(job.tmp, { recursive: true, mode: 0o700 });
  const copy = join(job.tmp, 'copy.sqlite'), locked = join(job.tmp, 'copy.glbackup');
  try {
    needRoom(job.tmp, statSync(job.file).size + (statSync(job.file + '-wal', { throwIfNoEntry: false })?.size ?? 0), 'a backup', o.free);

    const live = new DatabaseSync(job.file);
    try { live.exec('PRAGMA busy_timeout = 15000'); live.prepare('VACUUM INTO ?').run(copy); } finally { live.close(); }
    const counts = inspect(copy), databaseBytes = statSync(copy).size, sha256 = await sha256Of(copy);

    const at = new Date(), key = copyName(at, job.keys.publicKey);
    const box = await lock(copy, locked, job.keys, { at: at.toISOString(), site: job.site, encryptionKey: job.encryptionKey, bytes: databaseBytes, sha256, counts });
    rmSync(copy);

    for (let attempt = 1; ; attempt++) {
      try { await put(job.place, key, { body: createReadStream(locked), length: box.bytes, sha256: box.sha256, signal }); break; } catch (e) {
        if (attempt === 3 || !(e instanceof R2Error) || (e.status && e.status < 500 && e.status !== 429)) throw e;
        await sleep(attempt * (o.pause ?? 5000));
      }
    }
    // what counts is what can be read back: it is opened and compared byte by byte
    try {
      const back = await open(await get(job.place, key, signal), () => box.key);
      if (back.sha256 !== sha256) throw new BackupError('mismatch');
    } catch (e) {
      if (e instanceof R2Error) throw e;
      await remove(job.place, key, signal).catch(() => {});
      throw new BackupError(signal.aborted ? 'Cloudflare R2 took too long' : 'The copy that arrived at Cloudflare is not the one that was sent');
    }

    // from here on the backup is good, whatever happens to the old ones
    let removed = 0, copies = 0, note: string | undefined;
    try {
      const all = await copiesIn(job.place, signal);
      copies = all.length;
      for (const old of all.slice(ALWAYS_KEEP)) {
        if (old.at > started - job.keepDays * 86400_000) continue;
        try { await remove(job.place, old.key, signal); removed++; } catch (e) { if (!(e instanceof R2Error && e.code === 'ObjectLockedByBucketPolicy')) throw e; }
      }
    } catch (e) { note = `Old copies could not be deleted: ${(e as Error).message}`; }
    return { at: at.getTime(), key, bytes: box.bytes, databaseBytes, seconds: Math.round((Date.now() - started) / 1000), counts, copies: copies - removed, removed, ...(note ? { note } : {}) };
  } finally { rmSync(job.tmp, { recursive: true, force: true }); }
}

/** Can this token write, read, list and delete in this bucket? */
export async function checkPlace(place: R2Place): Promise<void> {
  const signal = AbortSignal.timeout(30_000), key = `check/${crypto.randomUUID()}.txt`, text = 'GraceLink connection check';
  await put(place, key, { body: text, type: 'text/plain', signal });
  let back = '';
  for await (const b of await get(place, key, signal)) back += b;
  if (back !== text) throw new BackupError('The bucket gave back something else than what was written');
  await list(place, FOLDER, signal);
  try { await remove(place, key, signal); } catch (e) { if (!(e instanceof R2Error && e.code === 'ObjectLockedByBucketPolicy')) throw e; }
}
