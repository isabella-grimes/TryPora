/** Admin: bot protection (Cloudflare Turnstile keys, the check that proves them, where it is on). Mounted inside adminRoutes: session, CSRF and origin checks already ran. */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import { deleteAppSecret, setAppSecret } from './app-secrets';
import { checkHuman, getTurnstile, isTestKey, protectionState, saveTurnstile, TURNSTILE_SECRET, TurnstileSetupSchema, type TurnstileSetup } from './human';
import type { AppContext } from './platform';
import { audit, now } from './repo';
import { rateLimitAllow } from './search';

type Role = 'super_admin' | 'manager' | 'viewer';
type HEnv = { Variables: { app: AppContext; user: { id: string; email: string; role: Role } } };
const RANK: Record<Role, number> = { viewer: 1, manager: 2, super_admin: 3 };
const role = (min: Role) => async (c: Context<HEnv>, next: Next) => {
  if (RANK[c.get('user').role] < RANK[min]) return c.json({ error: `Requires ${min} role` }, 403);
  await next();
};
const body = async (c: Context) => c.req.json().catch(() => ({}));

export const humanRoutes = new Hono<HEnv>();

humanRoutes.get('/protection', role('manager'), async (c) => c.json(await protectionState(c.get('app'))));

humanRoutes.put('/protection', role('super_admin'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = z.object({ setup: TurnstileSetupSchema, secret: z.string().trim().max(200).optional() }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Check the form', issues: p.error.issues.map((i) => ({ path: i.path.slice(1).join('.'), message: i.message })) }, 400);
  const { setup: wanted, secret } = p.data;
  const before = await getTurnstile(app.db);
  if (secret) {
    if (secret === wanted.siteKey || !/^[0-9]x[A-Za-z0-9_-]{31,120}$/.test(secret)) return c.json({ error: 'This is not a secret key. It is the longer of the two keys' }, 400);
  }
  if (!app.isDev && (isTestKey(wanted.siteKey) || isTestKey(secret ?? ''))) return c.json({ error: 'This is one of Cloudflare\'s test keys. It lets everybody through' }, 400);
  // other keys have to prove themselves again
  const provenAt = secret || wanted.siteKey !== before.siteKey ? null : before.provenAt;
  if ((wanted.forms || wanted.login) && !provenAt) {
    if (!(secret || wanted.siteKey !== before.siteKey)) return c.json({ error: 'Test the keys first. Then you can switch the protection on' }, 409);
    wanted.forms = wanted.login = false;
  }
  if (secret) {
    await setAppSecret(app, TURNSTILE_SECRET, secret, user.id);
    await audit(app.db, user, 'protection.secret_set', 'protection', 'turnstile', null, null);
  }
  const after: TurnstileSetup = { ...wanted, provenAt };
  await saveTurnstile(app.db, after);
  const changed = (['siteKey', 'forms', 'login'] as const).filter((k) => after[k] !== before[k]);
  if (changed.length) await audit(app.db, user, 'protection.updated', 'protection', 'turnstile', Object.fromEntries(changed.map((k) => [k, after[k]])), null);
  return c.json(await protectionState(app));
});

/** Forgets the secret key, which switches the protection off. */
humanRoutes.delete('/protection/secret', role('super_admin'), async (c) => {
  const app = c.get('app');
  await saveTurnstile(app.db, { ...(await getTurnstile(app.db)), forms: false, login: false, provenAt: null });
  await deleteAppSecret(app.db, TURNSTILE_SECRET);
  await audit(app.db, c.get('user'), 'protection.secret_deleted', 'protection', 'turnstile', null, null);
  return c.json(await protectionState(app));
});

/** The admin's own browser made a token with the saved site key: does the saved secret key confirm it? */
humanRoutes.post('/protection/test', role('super_admin'), async (c) => {
  const app = c.get('app');
  if (!(await rateLimitAllow(app, 'protection:test', 20, 60))) return c.json({ error: 'Please wait a minute' }, 429);
  const p = z.object({ token: z.string().min(1).max(2048) }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'The check on this page did not finish. Try again' }, 400);
  const v = await checkHuman(app, 'setup', p.data.token);
  if (!v.ok) {
    const { hosts } = await protectionState(app);
    return c.json({ error: v.why === 'secret' ? 'Cloudflare does not accept the secret key. Copy it again from the widget\'s settings'
      : v.why === 'keys' ? 'The two keys do not belong together. Copy both from the same widget'
      : v.why === 'no_answer' ? 'Cloudflare did not answer. Try again'
      : v.detail === 'hostname' ? `Cloudflare made this check for another website. Open the admin panel at ${hosts.join(' or ')} and add that address to the widget`
      : `Cloudflare did not confirm the check${v.detail ? ` (${v.detail})` : ''}. Try again` }, 400);
  }
  await saveTurnstile(app.db, { ...(await getTurnstile(app.db)), provenAt: now() });
  await audit(app.db, c.get('user'), 'protection.tested', 'protection', 'turnstile', null, null);
  return c.json(await protectionState(app));
});
