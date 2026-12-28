/**
 * Bot protection with Cloudflare Turnstile. The page asks Cloudflare for a one-time answer ("token"), sends it with the
 * form in the header cf-turnstile-response, and this server asks Cloudflare whether it is real before the form is read.
 *
 * - The site key is public. The secret key is stored encrypted and never leaves the server.
 * - Nothing can be switched on before the saved keys passed a real check from the admin panel, so wrong keys cannot
 *   close the forms or the admin's own login. BOT_CHECK=off in the server's settings switches all of it off.
 * - Without a clear yes from Cloudflare the form is refused.
 */
import { safeFetch } from '@gracelink/core';
import type { Context, Next } from 'hono';
import * as z from 'zod';
import { appSecretHints, getAppSecret } from './app-secrets';
import { alertStaff } from './mail';
import { report } from './monitor';
import type { AppContext, Db } from './platform';
import { getPrivateSetting, setPrivateSetting } from './repo';
import { rateLimitAllow } from './search';
import { hashIp } from './security';
import { clientIp } from './visitor';

export const TURNSTILE_SECRET = 'turnstile_secret';
const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const KEY = 'turnstile_setup';

/** What the token was made for. One for a visa request cannot be used to sign in. */
export type HumanAction = 'booking' | 'tour' | 'visa' | 'visa_check' | 'service' | 'login' | 'setup';
export type HumanPart = 'forms' | 'login';

/** Cloudflare's public keys for trying things out: they let everybody through. */
export const isTestKey = (key: string) => /^[123]x0{10}/.test(key);

export const TurnstileSetupSchema = z.object({
  // a secret key is longer: this one is shown to every visitor, so the two must not be mixed up
  siteKey: z.string().trim().regex(/^([0-9]x[A-Za-z0-9_-]{15,30})?$/, 'This is not a site key. It is the shorter of the two keys').default(''),
  /** booking, tour, visa and service forms */
  forms: z.boolean().default(false),
  /** the sign-in page of the admin panel */
  login: z.boolean().default(false),
});
export type TurnstileSetup = z.infer<typeof TurnstileSetupSchema> & {
  /** when these two keys passed a real check */
  provenAt: number | null;
};

export async function getTurnstile(db: Db): Promise<TurnstileSetup> {
  const raw = JSON.parse((await getPrivateSetting(db, KEY)) ?? '{}');
  const p = TurnstileSetupSchema.safeParse(raw);
  return p.success ? { ...p.data, provenAt: Number(raw.provenAt) || null } : { ...TurnstileSetupSchema.parse({}), provenAt: null };
}
export const saveTurnstile = (db: Db, s: TurnstileSetup) => setPrivateSetting(db, KEY, JSON.stringify(s));

export const switchedOff = (app: AppContext) => /^(off|0|false|no)$/i.test(app.env.BOT_CHECK || '');

/** The site key where the check is on, null where it is not. */
export async function siteKeyFor(app: AppContext, part: HumanPart): Promise<string | null> {
  if (switchedOff(app)) return null;
  const s = await getTurnstile(app.db);
  return s[part] && s.provenAt && s.siteKey ? s.siteKey : null;
}

/** The addresses this site is reached at: a token made on any other page is not accepted. */
function ourHosts(app: AppContext): Set<string> {
  const hosts = new Set<string>();
  for (const url of [app.env.PUBLIC_SITE_URL || 'https://trypora.example.invalid', ...(app.env.ALLOWED_ORIGINS || '').split(',')]) {
    try { const h = new URL(url.trim()).hostname; hosts.add(h); if (h.startsWith('www.')) hosts.add(h.slice(4)); else hosts.add('www.' + h); } catch { /* empty */ }
  }
  return hosts;
}

export type Verdict = { ok: true } | { ok: false; why: 'refused' | 'keys' | 'no_answer' | 'secret'; detail?: string };

/** Asks Cloudflare whether this token is real, unused, and was made on this site for this form. */
export async function checkHuman(app: AppContext, action: HumanAction, token: string | undefined): Promise<Verdict> {
  if (!token || token.length > 2048) return { ok: false, why: 'refused', detail: 'missing' };
  const secret = await getAppSecret(app, TURNSTILE_SECRET).catch(() => null);
  if (!secret) return { ok: false, why: 'secret' };
  let r: any;
  try {
    // the visitor's IP address is optional and left out: over IPv6 Cloudflare sees another one than we do
    const res = await safeFetch({
      url: VERIFY, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      // the same number on a second try lets Cloudflare answer again for a token it has just seen
      body: new URLSearchParams({ secret, response: token, idempotency_key: crypto.randomUUID() }).toString(),
    }, { timeoutMs: 8000, maxBytes: 20_000, retries: 1, maxRedirects: 0 });
    r = JSON.parse(res.text);
  } catch { return { ok: false, why: 'no_answer' }; }
  const codes: string[] = Array.isArray(r?.['error-codes']) ? r['error-codes'].map(String) : [];
  if (r?.success !== true) {
    if (codes.some((c) => c.endsWith('-input-secret'))) return { ok: false, why: 'secret' };
    if (codes.includes('internal-error')) return { ok: false, why: 'no_answer' };
    return { ok: false, why: codes.includes('invalid-input-response') ? 'keys' : 'refused', detail: codes.join() };
  }
  // Cloudflare's test keys say yes to everybody: only for local development
  if (r.metadata?.result_with_testing_key) return app.isDev ? { ok: true } : { ok: false, why: 'refused', detail: 'test key' };
  if (r.action !== action) return { ok: false, why: 'refused', detail: 'action' };
  if (!ourHosts(app).has(String(r.hostname))) return { ok: false, why: 'refused', detail: 'hostname' };
  return { ok: true };
}

/** In front of a form's own code, which stays as it is. */
export const humansOnly = (action: HumanAction, part: HumanPart = 'forms') => async (c: Context<any>, next: Next) => {
  const app: AppContext = c.get('app');
  if (!(await siteKeyFor(app, part))) return next();
  c.header('cache-control', 'no-store');
  // so that nobody can make this server ask Cloudflare without end
  if (!(await rateLimitAllow(app, `human:${await hashIp(clientIp(c), app.env.IP_HASH_SALT)}`, 30, 60))) return c.json({ error: 'Too many attempts, please wait a minute.' }, 429);
  const v = await checkHuman(app, action, c.req.header('cf-turnstile-response'));
  if (v.ok) return next();
  if (v.why === 'secret' || v.why === 'no_answer') {
    report(app, 'Bot protection', `${v.why === 'secret' ? 'Cloudflare does not accept the saved secret key' : 'Cloudflare did not answer'}, a form was refused`);
    // forms are closed now, and nobody else would notice
    if (await rateLimitAllow(app, 'human:alert', 1, 6 * 3600)) {
      app.defer(alertStaff(app, 'Bot protection is turning visitors away', [v.why === 'secret' ? 'Cloudflare does not accept the saved secret key any more. Save the new one under Bot protection, or switch the protection off.' : 'Cloudflare did not answer when we asked whether a visitor is real. If this goes on, switch the protection off for a while.'], '/protection'));
    }
    return c.json({ error: 'The security check is not available right now. Please try again in a moment, or contact our team.', code: 'human_check' }, 503);
  }
  return c.json({ error: 'We could not confirm that you are not a robot. Please try again.', code: 'human_check' }, 403);
};

export async function protectionState(app: AppContext) {
  return { setup: await getTurnstile(app.db), secret: (await appSecretHints(app.db, [TURNSTILE_SECRET]))[TURNSTILE_SECRET], off: switchedOff(app), hosts: [...ourHosts(app)].filter((h) => !h.startsWith('www.')) };
}
