/** Admin: backups to Cloudflare R2 (connection, recovery key, switch, run, list). Mounted inside adminRoutes: session, CSRF and origin checks already ran. Super admins only. */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import { deleteAppSecret, setAppSecret } from './app-secrets';
import { backupOverview, backupRunning, BackupSettingsSchema, getBackupSetup, getBackupState, placeOf, R2_ID, R2_SECRET, readAddress, runBackup, saveBackupSetup, WRITER_KEY } from './backups';
import { alertStaff } from './mail';
import type { AppContext } from './platform';
import { proven } from './reauth';
import { audit, getPrivateSetting, now, setPrivateSetting } from './repo';
import { rateLimitAllow } from './search';

type Role = 'super_admin' | 'manager' | 'viewer';
type BEnv = { Variables: { app: AppContext; user: { id: string; email: string; role: Role; sessionHash: string } } };

export const backupRoutes = new Hono<BEnv>();
backupRoutes.use('/backups/*', async (c: Context<BEnv>, next: Next) => {
  if (c.get('user').role !== 'super_admin') return c.json({ error: 'Requires super_admin role' }, 403);
  if (!c.get('app').backups && c.req.method !== 'GET') return c.json({ error: 'These backups are for GraceLink on your own server' }, 409);
  await next();
});
const body = async (c: Context) => c.req.json().catch(() => ({}));

/** After the password (and code) was given once, this session need not give it again for ten minutes. */
const PROOF_SECONDS = 600;
const proofKey = (c: Context<BEnv>) => `backup-proof:${c.get('user').sessionHash}`;
const isProven = async (c: Context<BEnv>) => (await c.get('app').cache.get(proofKey(c))) === '1';
async function askAgain(c: Context<BEnv>): Promise<Response | null> {
  if (await isProven(c)) return null;
  const no = await proven(c, { password: true });
  if (!no) await c.get('app').cache.put(proofKey(c), '1', PROOF_SECONDS);
  return no;
}
const state = async (c: Context<BEnv>) => {
  const app = c.get('app');
  const me = await app.db.first<{ on: number }>('SELECT totp_enc IS NOT NULL AS "on" FROM users WHERE id=?', c.get('user').id);
  return c.json({ ...(await backupOverview(app)), proven: await isProven(c), twoStep: !!me?.on });
};
/** When this set-up has no copy of its own yet, it gets one now and not next night. */
async function firstCopy(app: AppContext, anew = false) {
  const s = await getBackupSetup(app.db), { last } = await getBackupState(app.db);
  if (!s.on || !s.publicKey || !s.address) return;
  if (anew || !last || !last.key.includes(`-${app.backups!.keyName(s.publicKey)}.`) || now() - last.at > 3600_000) app.defer(runBackup(app));
}
const tell = (c: Context<BEnv>, what: string) => {
  const app = c.get('app');
  app.defer(alertStaff(app, 'The backup settings were changed', [`${c.get('user').email} ${what}.`, 'If nobody in your team did this, sign in, change your password and check the backups.'], '/backups'));
};

backupRoutes.get('/backups/state', state);

backupRoutes.get('/backups/copies', async (c) => {
  const app = c.get('app'), place = app.backups ? await placeOf(app, await getBackupSetup(app.db)) : null;
  if (!place) return c.json({ copies: [] });
  try { return c.json({ copies: await app.backups!.copies(place) }); } catch (e) { return c.json({ error: (e as Error).message }, 502); }
});

/** Saved only when the keys work: a file is written to the bucket, read back and deleted. */
backupRoutes.put('/backups/connection', async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = z.object({ address: z.string().max(300), id: z.string().trim().max(200), secret: z.string().trim().max(200) }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Fill in all three fields' }, 400);
  const a = readAddress(p.data.address);
  if (!a) return c.json({ error: 'This is not the address of an R2 bucket. It starts with https:// and has r2.cloudflarestorage.com in it' }, 400);
  if (!/^[0-9a-f]{32}$/i.test(p.data.id)) return c.json({ error: 'This is not an Access Key ID. It has 32 letters and digits' }, 400);
  if (!/^[0-9a-f]{64}$/i.test(p.data.secret)) return c.json({ error: 'This is not a Secret Access Key. It has 64 letters and digits. Cloudflare also shows a longer or shorter "token value", which is not used here' }, 400);
  const no = await askAgain(c);
  if (no) return no;
  try { await app.backups!.check({ base: a.base, bucket: a.bucket, id: p.data.id, secret: p.data.secret }); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  await setAppSecret(app, R2_ID, p.data.id, user.id);
  await setAppSecret(app, R2_SECRET, p.data.secret, user.id);
  const before = await getBackupSetup(app.db);
  await saveBackupSetup(app.db, { ...before, address: a.address });
  await audit(app.db, user, 'backup.connected', 'backup', a.bucket, { address: a.address }, null);
  tell(c, `connected the backups to the bucket ${a.bucket}`);
  await firstCopy(app, before.address !== a.address);
  return state(c);
});

backupRoutes.delete('/backups/connection', async (c) => {
  const app = c.get('app');
  await saveBackupSetup(app.db, { ...(await getBackupSetup(app.db)), address: '', on: false });
  for (const n of [R2_ID, R2_SECRET]) await deleteAppSecret(app.db, n);
  await audit(app.db, c.get('user'), 'backup.disconnected', 'backup', 'r2', null, null);
  tell(c, 'disconnected the backups. No new copies are made');
  return state(c);
});

const PENDING = 'backup_key_pending';
/** A new recovery key. It is shown now and never again; it counts only once the person has shown that they saved it. */
backupRoutes.post('/backups/key', async (c) => {
  const no = await askAgain(c);
  if (no) return no;
  const app = c.get('app'), recoveryKey = app.backups!.newRecoveryKey(), { publicKey } = app.backups!.keysOf(recoveryKey);
  await setPrivateSetting(app.db, PENDING, JSON.stringify({ publicKey, by: c.get('user').id, until: now() + 3600_000 }));
  return c.json({ recoveryKey, name: app.backups!.keyName(publicKey) });
});

backupRoutes.post('/backups/key/confirm', async (c) => {
  const app = c.get('app'), user = c.get('user');
  if (!(await rateLimitAllow(app, 'backup:key', 20, 3600))) return c.json({ error: 'Too many tries. Wait an hour.' }, 429);
  const p = z.object({ recoveryKey: z.string().max(100) }).safeParse(await body(c));
  const pending = JSON.parse((await getPrivateSetting(app.db, PENDING)) ?? 'null');
  if (!pending || pending.until < now() || pending.by !== user.id) return c.json({ error: 'This took too long. Make a new recovery key' }, 409);
  let keys;
  try { keys = app.backups!.keysOf(p.success ? p.data.recoveryKey : ''); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  if (keys.publicKey !== pending.publicKey) return c.json({ error: 'This is not the key that was just made. Look at your saved copy again' }, 400);
  await setAppSecret(app, WRITER_KEY, keys.writerKey, user.id);
  await saveBackupSetup(app.db, { ...(await getBackupSetup(app.db)), publicKey: keys.publicKey, keyAt: now() });
  await setPrivateSetting(app.db, PENDING, null);
  await audit(app.db, user, 'backup.key_set', 'backup', app.backups!.keyName(keys.publicKey), null, null);
  tell(c, `made a new recovery key (${app.backups!.keyName(keys.publicKey)}). New copies open only with that one`);
  await firstCopy(app);
  return state(c);
});

backupRoutes.put('/backups/settings', async (c) => {
  const app = c.get('app');
  const p = BackupSettingsSchema.safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Copies can be kept for 14 to 90 days' }, 400);
  const before = await getBackupSetup(app.db);
  if (p.data.on && !(before.publicKey && (await placeOf(app, before)))) return c.json({ error: 'Connect the bucket and make a recovery key first' }, 409);
  await saveBackupSetup(app.db, { ...before, ...p.data });
  await audit(app.db, c.get('user'), 'backup.settings', 'backup', 'r2', p.data, null);
  if (before.on && !p.data.on) tell(c, 'switched the nightly backup off');
  if (!before.on) await firstCopy(app);
  return state(c);
});

backupRoutes.post('/backups/run', async (c) => {
  const app = c.get('app'), s = await getBackupSetup(app.db);
  if (!s.publicKey || !(await placeOf(app, s))) return c.json({ error: 'Connect the bucket and make a recovery key first' }, 409);
  if (backupRunning()) return c.json({ error: 'A backup is already running' }, 409);
  if (!(await rateLimitAllow(app, 'backup:run', 6, 3600))) return c.json({ error: 'Six backups an hour are enough. Try again later' }, 429);
  await audit(app.db, c.get('user'), 'backup.run', 'backup', 'r2', null, null);
  app.defer(runBackup(app));
  return state(c);
});
