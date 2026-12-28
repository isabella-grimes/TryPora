/**
 * "Is it still you?" for the few things a signed-in session alone may not do, because it could be an unlocked computer:
 * the password again, and a code from the authenticator app once two-step login is on.
 */
import type { Context } from 'hono';
import * as z from 'zod';
import type { AppContext } from './platform';
import { rateLimitAllow } from './search';
import { verifyPassword } from './security';
import { useCode } from './two-step';

type PEnv = { Variables: { app: AppContext; user: { id: string; email: string; sessionHash: string } } };
const Proof = z.object({ password: z.string().max(200).default(''), code: z.string().max(20).default('') });

/** Null when the person proved it, otherwise the answer to send. Reads `password` and `code` from the request's JSON. */
export async function proven(c: Context<any>, needs: { password: boolean }): Promise<Response | null> {
  const { app, user: me } = (c as Context<PEnv>).var;
  if (!(await rateLimitAllow(app, `prove:${me.id}`, 8, 900))) return c.json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
  const p = Proof.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const u = await app.db.first<{ id: string; password_hash: string; totp_enc: string | null }>('SELECT id, password_hash, totp_enc FROM users WHERE id=?', me.id);
  if (!u) return c.json({ error: 'Not found' }, 404);
  if (needs.password && !(await verifyPassword(p.data.password, u.password_hash))) return c.json({ error: 'The password is wrong' }, 400);
  if (u.totp_enc && !(await useCode(app, u, p.data.code))) return c.json({ error: 'The code is wrong or was already used. Wait for the next one.' }, 400);
  return null;
}
