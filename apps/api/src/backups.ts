/**
 * Backups to a private Cloudflare R2 bucket, for the self-hosted server: every night one locked copy of the database.
 * What is saved, when a copy is due, what is written down about it and who hears of a failure is here; making, sending
 * and checking the copy is the server's work (server/backup/). Absent on Cloudflare, where D1 keeps its own history.
 *
 * Whoever decides where the copies go and which key opens them could take the whole database, so both need the
 * password again (reauth.ts), and the team is told by email.
 */
import * as z from 'zod';
import { appSecretHints, getAppSecret } from './app-secrets';
import { alertStaff, staffHears } from './mail';
import { report } from './monitor';
import type { AppContext, Db } from './platform';
import { getPrivateSetting, now, setPrivateSetting } from './repo';
import { rateLimitAllow } from './search';

export const R2_ID = 'r2_access_key_id', R2_SECRET = 'r2_secret_access_key', WRITER_KEY = 'backup_writer_key';
/** the bucket this platform suggests */
const BUCKET = 'gracelink-backups';

export interface R2Place { base: string; bucket: string; id: string; secret: string }
export interface Copy { key: string; at: number; bytes: number; recoveryKey: string }
export interface BackupResult { at: number; key: string; bytes: number; databaseBytes: number; seconds: number; counts: Record<string, number>; copies: number; removed: number; note?: string }
/** What only the self-hosted server can do (server/backup/engine.ts). Errors carry a sentence for people. */
export interface BackupEngine {
  newRecoveryKey(): string;
  keysOf(recoveryKey: string): { publicKey: string; writerKey: string };
  keyName(publicKey: string): string;
  /** writes, reads, lists and deletes a small file */
  check(p: R2Place): Promise<void>;
  copies(p: R2Place): Promise<Copy[]>;
  run(p: R2Place, keys: { publicKey: string; writerKey: string }, keepDays: number): Promise<BackupResult>;
}

const SetupSchema = z.object({
  /** https://<account>[.eu].r2.cloudflarestorage.com/<bucket> */
  address: z.string().default(''),
  publicKey: z.string().default(''),
  keyAt: z.number().default(0),
  on: z.boolean().default(false),
  keepDays: z.number().default(30),
});
export type BackupSetup = z.infer<typeof SetupSchema>;
export const BackupSettingsSchema = z.object({ on: z.boolean(), keepDays: z.number().int().min(14).max(90) });

const StateSchema = z.object({
  last: z.custom<BackupResult>().nullable().default(null),
  triedAt: z.number().default(0),
  error: z.string().nullable().default(null),
});
export type BackupState = z.infer<typeof StateSchema>;

const read = async <T>(db: Db, key: string, schema: z.ZodType<T>): Promise<T> => {
  const p = schema.safeParse(JSON.parse((await getPrivateSetting(db, key)) ?? '{}'));
  return p.success ? p.data : schema.parse({});
};
export const getBackupSetup = (db: Db) => read<BackupSetup>(db, 'backup_setup', SetupSchema as z.ZodType<BackupSetup>);
export const saveBackupSetup = (db: Db, s: BackupSetup) => setPrivateSetting(db, 'backup_setup', JSON.stringify(s));
export const getBackupState = (db: Db) => read<BackupState>(db, 'backup_state', StateSchema as z.ZodType<BackupState>);
const saveBackupState = (db: Db, s: BackupState) => setPrivateSetting(db, 'backup_state', JSON.stringify(s));

/** The "S3 API" address as Cloudflare shows it, with or without the bucket's name. Nothing else is ever called. */
export function readAddress(text: string): { address: string; base: string; bucket: string } | null {
  const m = /^https:\/\/([0-9a-f]{32}(?:\.(?:eu|us))?\.r2\.cloudflarestorage\.com)(?:\/([a-z0-9][a-z0-9-]{1,61}[a-z0-9]))?\/?$/.exec(text.trim());
  if (!m) return null;
  const base = `https://${m[1]}`, bucket = m[2] || BUCKET;
  return { address: `${base}/${bucket}`, base, bucket };
}

export async function placeOf(app: AppContext, s: BackupSetup): Promise<R2Place | null> {
  const a = readAddress(s.address);
  const [id, secret] = a ? await Promise.all([getAppSecret(app, R2_ID), getAppSecret(app, R2_SECRET)]) : [null, null];
  return a && id && secret ? { base: a.base, bucket: a.bucket, id, secret } : null;
}

/** 02:00 UTC, when hardly anybody books. */
const HOUR = 2;
/** A copy is due when there is none since the last 02:00. After a failure it is tried again every hour. */
export function backupDue(s: BackupSetup, st: BackupState, t = now()): boolean {
  if (!s.on || !s.address || !s.publicKey) return false;
  const slot = new Date(t); slot.setUTCHours(HOUR, 0, 0, 0);
  if (slot.getTime() > t) slot.setUTCDate(slot.getUTCDate() - 1);
  return (st.last?.at ?? 0) < slot.getTime() && t - st.triedAt > 3600_000 - 60_000;
}

/** When the running backup began, from its first line to its last: there is never a second one next to it. */
let since: number | null = null;
export const backupRunning = () => since;

/** Makes one copy now and writes down how it went. Never throws. */
export async function runBackup(app: AppContext): Promise<void> {
  if (!app.backups || since) return;
  since = now();
  try { await oneBackup(app, app.backups, since); } catch (e) { report(app, 'Backup', e, { job: true }); } finally { since = null; }
}
async function oneBackup(app: AppContext, engine: BackupEngine, triedAt: number) {
  const before = await getBackupState(app.db);
  try {
    // the mark comes first: a crash in the middle must not lead to one attempt after the other
    await saveBackupState(app.db, { ...before, triedAt });
    const s = await getBackupSetup(app.db);
    const [place, writerKey] = [await placeOf(app, s), await getAppSecret(app, WRITER_KEY)];
    if (!place || !writerKey || !s.publicKey) throw new Error('The connection or the recovery key is missing. Set it up again under Backups');
    const last = await engine.run(place, { publicKey: s.publicKey, writerKey }, s.keepDays);
    await saveBackupState(app.db, { last, triedAt, error: null });
    console.log(`backup ${last.key} sent and checked in ${last.seconds} s`);
  } catch (e) {
    const error = (e as Error).message || 'Unknown error';
    report(app, 'Backup', e, { job: true });
    await saveBackupState(app.db, { ...before, triedAt, error }).catch(() => {});
    if (await rateLimitAllow(app, 'backup:alert', 1, 20 * 3600)) {
      await alertStaff(app, 'The backup did not work', [`${error}.`, before.last ? `The last good backup is from ${new Date(before.last.at).toUTCString().slice(5, 22)} (UTC).` : 'There is no good backup yet.', 'It is tried again every hour.'], '/backups');
    }
  }
}

/** From the 15-minute job. */
export async function backupIfDue(app: AppContext): Promise<void> {
  if (app.backups && backupDue(await getBackupSetup(app.db), await getBackupState(app.db))) await runBackup(app);
}

export async function backupOverview(app: AppContext) {
  const engine = app.backups;
  if (!engine) return { available: false as const };
  const [s, st, hints, alerts] = await Promise.all([getBackupSetup(app.db), getBackupState(app.db), appSecretHints(app.db, [R2_ID, R2_SECRET]), staffHears(app)]);
  return {
    available: true as const, suggestedBucket: BUCKET,
    connection: s.address && hints[R2_ID] && hints[R2_SECRET] ? { address: s.address, bucket: readAddress(s.address)?.bucket, id: hints[R2_ID], secret: hints[R2_SECRET] } : null,
    key: s.publicKey ? { name: engine.keyName(s.publicKey), at: s.keyAt } : null,
    on: s.on, keepDays: s.keepDays, alerts,
    runningSince: since, last: st.last, triedAt: st.triedAt, error: st.error,
  };
}
