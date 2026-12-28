/** Admin: a person's own authenticator app, and the rule that everyone needs one. Mounted inside adminRoutes (session, CSRF and origin checks already ran). */
import { Hono, type Context } from 'hono';
import * as z from 'zod';
import type { AppContext } from './platform';
import { proven } from './reauth';
import { audit, setPrivateSetting } from './repo';
import { rateLimitAllow } from './search';
import { finishSetup, isRequired, newRecoveryCodes, otpauthUri, startSetup, turnOff, twoStepState } from './two-step';

interface SessionUser { id: string; email: string; role: 'super_admin' | 'manager' | 'viewer'; sessionHash: string }
type HEnv = { Variables: { app: AppContext; user: SessionUser } };

export const twoStepRoutes = new Hono<HEnv>();

const Proof = z.object({ password: z.string().max(200).default(''), code: z.string().max(20).default('') });

twoStepRoutes.get('/me/two-step', async (c) => c.json(await twoStepState(c.get('app').db, c.get('user').id)));

/** Set-up, step 1 (also: moving to a new phone). The secret is shown to its owner only now. */
twoStepRoutes.post('/me/two-step/start', async (c) => {
  const no = await proven(c, { password: true });
  if (no) return no;
  const u = c.get('user');
  const secret = await startSetup(c.get('app'), u.id);
  return c.json({ secret, uri: otpauthUri(u.email, secret) });
});

/** Set-up, step 2: the app's first code. */
twoStepRoutes.post('/me/two-step/confirm', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (!(await rateLimitAllow(app, `prove:${u.id}`, 8, 900))) return c.json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  const p = Proof.safeParse(await c.req.json().catch(() => ({})));
  const r = await finishSetup(app, u.id, p.success ? p.data.code : '');
  if (r === 'expired') return c.json({ error: 'The set-up took too long. Start again.' }, 409);
  if (r === 'wrong') return c.json({ error: "That code does not match. Check that the phone's time is set automatically, then enter the newest code." }, 400);
  await app.db.run('DELETE FROM sessions WHERE user_id=? AND id_hash<>?', u.id, u.sessionHash);
  await app.db.run('DELETE FROM login_challenges WHERE user_id=?', u.id);
  await audit(app.db, u, 'auth.two_step_on', 'user', u.id, null);
  return c.json({ recovery_codes: r });
});

twoStepRoutes.post('/me/two-step/recovery-codes', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (!(await twoStepState(app.db, u.id)).on) return c.json({ error: 'Two-step login is off' }, 409);
  const no = await proven(c, { password: false });
  if (no) return no;
  const codes = await newRecoveryCodes(app, u.id);
  await audit(app.db, u, 'auth.recovery_codes_renewed', 'user', u.id, null);
  return c.json({ recovery_codes: codes });
});

twoStepRoutes.post('/me/two-step/off', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (await isRequired(app.db)) return c.json({ error: 'Two-step login is required for everyone. A super admin can change that under Users & audit.' }, 409);
  const no = await proven(c, { password: true });
  if (no) return no;
  await turnOff(app.db, u.id);
  await audit(app.db, u, 'auth.two_step_off', 'user', u.id, null);
  return c.json({ ok: true });
});

twoStepRoutes.put('/two-step/required', async (c) => {
  const app = c.get('app');
  const u = c.get('user');
  if (u.role !== 'super_admin') return c.json({ error: 'Requires super_admin role' }, 403);
  const p = z.object({ required: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  if (p.data.required && !(await twoStepState(app.db, u.id)).on) return c.json({ error: 'Turn on two-step login for yourself first' }, 409);
  await setPrivateSetting(app.db, 'require_two_step', p.data.required ? '1' : null);
  await audit(app.db, u, 'auth.two_step_required', 'settings', null, { required: p.data.required });
  return c.json({ required: p.data.required });
});
