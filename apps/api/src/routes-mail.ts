/** Admin: email (Cloudflare Email Service connection, what is sent, emails written by staff, the sending log). Mounted inside adminRoutes: session, CSRF and origin checks already ran. */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import type { AppContext } from './platform';
import { appSecretHints, deleteAppSecret, setAppSecret } from './app-secrets';
import { bookingEvent, bookingPapers, getBooking } from './booking';
import { emailKey } from './crm';
import { checkCloudflare, getMailSetup, letter, MailError, mailRoute, MAIL_TOKEN, MailSetupSchema, saveMailSetup, sendMail, staffAddress, type MailSetup } from './mail';
import { audit, now } from './repo';
import { rateLimitAllow } from './search';
import { shortId } from './security';

type Role = 'super_admin' | 'manager' | 'viewer';
type HEnv = { Variables: { app: AppContext; user: { id: string; email: string; role: Role } } };
const RANK: Record<Role, number> = { viewer: 1, manager: 2, super_admin: 3 };
const role = (min: Role) => async (c: Context<HEnv>, next: Next) => {
  if (RANK[c.get('user').role] < RANK[min]) return c.json({ error: `Requires ${min} role` }, 403);
  await next();
};
const body = async (c: Context) => c.req.json().catch(() => ({}));

export const mailRoutes = new Hono<HEnv>();

async function state(app: AppContext) {
  const setup = await getMailSetup(app.db), route = await mailRoute(app);
  return {
    setup, token: (await appSecretHints(app.db, [MAIL_TOKEN]))[MAIL_TOKEN], via: route?.via ?? null, sender: route?.from ?? null, staff: await staffAddress(app),
    /** what the server was started with, used while Cloudflare is not switched on here */
    server: !!(app.env.EMAIL && app.env.EMAIL_FROM), domain: new URL(app.env.PUBLIC_SITE_URL || 'https://trypora.example.invalid').hostname.replace(/^www\./, ''),
  };
}

mailRoutes.get('/mail', async (c) => c.json(await state(c.get('app'))));

/** The last emails: to whom, the subject and what came of each. */
mailRoutes.get('/mail/log', role('manager'), async (c) => {
  const p = z.object({ booking: z.string().max(40).optional(), status: z.enum(['failed']).optional() }).safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid query' }, 400);
  const { booking, status } = p.data;
  const rows = await c.get('app').db.all(`SELECT e.id, e.at, e.kind, e.to_email, e.subject, e.via, e.status, e.error, e.booking_id, e.sent_by, b.ref FROM email_log e LEFT JOIN bookings b ON b.id=e.booking_id
    WHERE (? IS NULL OR e.booking_id=?) AND (? IS NULL OR e.status=?) ORDER BY e.at DESC LIMIT 100`, booking ?? null, booking ?? null, status ?? null, status ?? null);
  return c.json({ emails: rows });
});

mailRoutes.put('/mail', role('super_admin'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = z.object({ setup: MailSetupSchema, token: z.string().trim().max(300).optional() }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Check the form', issues: p.error.issues.map((i) => ({ path: i.path.slice(1).join('.'), message: i.message })) }, 400);
  const { setup: s, token } = p.data;
  if (token) {
    if (/^(cfk_|[a-f0-9]{37}$)/.test(token)) return c.json({ error: 'This looks like the Global API Key, which can change everything in your Cloudflare account. Create an API token that can only send email instead' }, 400);
    if (!/^[A-Za-z0-9_-]{30,200}$/.test(token)) return c.json({ error: 'This does not look like a Cloudflare API token' }, 400);
  }
  if (s.enabled) {
    const missing = [!s.accountId && 'the account ID', !token && !(await appSecretHints(app.db, [MAIL_TOKEN]))[MAIL_TOKEN] && 'the API token', !s.from && 'the sender address', !s.replyTo && 'the reply address'].filter(Boolean);
    if (missing.length) return c.json({ error: `To send through Cloudflare, enter ${missing.join(', ')}` }, 400);
  }
  if (token) {
    await setAppSecret(app, MAIL_TOKEN, token, user.id);
    await audit(app.db, user, 'mail.token_set', 'mail', 'cloudflare', null, null);
  }
  const before = await getMailSetup(app.db);
  await saveMailSetup(app.db, s);
  const changed = (Object.keys(s) as (keyof MailSetup)[]).filter((k) => s[k] !== before[k]);
  if (changed.length) await audit(app.db, user, 'mail.setup_updated', 'mail', 'cloudflare', Object.fromEntries(changed.map((k) => [k, s[k]])), null);
  return c.json(await state(app));
});

mailRoutes.delete('/mail/token', role('super_admin'), async (c) => {
  const app = c.get('app');
  await deleteAppSecret(app.db, MAIL_TOKEN);
  await audit(app.db, c.get('user'), 'mail.token_deleted', 'mail', 'cloudflare', null, null);
  return c.json(await state(app));
});

/** Asks Cloudflare whether the account ID and the token are right. Sends nothing. */
mailRoutes.post('/mail/check', role('manager'), async (c) => {
  if (!(await rateLimitAllow(c.get('app'), 'mail:check', 20, 60))) return c.json({ error: 'Please wait a minute' }, 429);
  try { return c.json({ ok: true, ...(await checkCloudflare(c.get('app'))) }); } catch (e) {
    if (e instanceof MailError) return c.json({ ok: false, error: e.message });
    throw e;
  }
});

/** One person cannot use up the day's emails for everybody, by mistake or with a stolen session. */
const mayWrite = async (app: AppContext, userId: string) => (await rateLimitAllow(app, `mail:user:${userId}`, 30, 3600)) && (await rateLimitAllow(app, 'mail:written', 150, 86400));
const TOO_MANY = { error: 'That is a lot of emails in a short time. Please wait before sending more.' };

const failed = (c: Context, e: unknown) => {
  if (e instanceof MailError) return c.json({ error: `Not sent: ${e.message}` }, 502);
  throw e;
};

mailRoutes.post('/mail/test', role('manager'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = z.object({ to: z.string().trim().max(200).pipe(z.email()) }).safeParse(await body(c));
  if (!p.success) return c.json({ error: 'Enter an email address' }, 400);
  if (!(await mayWrite(app, user.id))) return c.json(TOO_MANY, 429);
  try {
    const status = await sendMail(app, {
      to: p.data.to, subject: 'Test email from GraceLink Travel',
      ...(await letter(app, { lines: ['This is a test from your admin panel. If you can read it, sending works.', 'Now answer this email: your answer should arrive in the mailbox you chose for replies.'] })),
    }, { kind: 'test', sent_by: user.email });
    await audit(app.db, user, 'mail.test_sent', 'mail', null, null, null);
    return c.json({ ok: true, status });
  } catch (e) { return failed(c, e); }
});

const Message = z.object({
  /** who it goes to: a booking's customer, a contact in the CRM, or an address */
  booking_id: z.string().max(40).optional(), contact_id: z.string().max(40).optional(), to: z.string().trim().max(200).pipe(z.email('Enter an email address')).optional(),
  subject: z.string().trim().min(2, 'Write a subject').max(150), text: z.string().trim().min(2, 'Write a message').max(3500, 'The message is too long (3,500 letters at most)'),
  /** a booking's papers, as PDF */
  confirmation: z.boolean().default(false), invoice: z.boolean().default(false),
}).refine((m) => [m.booking_id, m.contact_id, m.to].filter(Boolean).length === 1, { message: 'Choose who gets the email', path: ['to'] });

/** An email a staff member wrote. It is kept in the booking's history and in the CRM. */
mailRoutes.post('/mail/send', role('manager'), async (c) => {
  const app = c.get('app'), user = c.get('user');
  const p = Message.safeParse(await body(c));
  if (!p.success) return c.json({ error: p.error.issues[0].message }, 400);
  const m = p.data;
  const b = m.booking_id ? await getBooking(app, m.booking_id) : null;
  const contact = m.contact_id ? await app.db.first<{ id: string; email: string | null }>('SELECT id, email FROM crm_contacts WHERE id=?', m.contact_id) : null;
  const to = b?.email ?? contact?.email ?? m.to;
  if ((m.booking_id && !b) || (m.contact_id && !contact)) return c.json({ error: 'Not found' }, 404);
  if (!to) return c.json({ error: 'This contact has no email address' }, 400);
  if (!(await mayWrite(app, user.id))) return c.json(TOO_MANY, 429);
  const papers = b && (m.confirmation || m.invoice) ? await bookingPapers(app, b, m) : [];
  // never say "attached" when it is not
  const lacks = (['confirmation', 'invoice'] as const).filter((k) => m[k] && !papers.some((x) => x.kind === k));
  if (lacks.length) return c.json({ error: `This booking has no ${lacks.join(' and no ')} to attach. Untick it, or confirm the booking first.` }, 409);
  let status: string;
  try {
    status = await sendMail(app, { to, subject: m.subject, ...(await letter(app, { lines: m.text.replace(/\r\n?/g, '\n').split(/\n{2,}/), locale: /[\u0600-\u06FF]/.test(m.text) ? 'ar' : 'en' })), attachments: papers }, { kind: 'message', booking_id: b?.id, sent_by: user.email });
  } catch (e) { return failed(c, e); }
  const note = `${m.subject}\n\n${m.text}${papers.length ? `\n\nAttached: ${papers.map((x) => x.filename).join(', ')}` : ''}`;
  if (b) await bookingEvent(app, b.id, user.email, 'email', `Email to the customer: ${note}`);
  const person = contact ?? (await app.db.first<{ id: string }>('SELECT id FROM crm_contacts WHERE email_key=?', emailKey(to)));
  if (person) await app.db.batch([
    { sql: 'INSERT INTO crm_activities(id,contact_id,kind,text,created_by,created_at) VALUES(?,?,?,?,?,?)', params: [shortId('ac'), person.id, 'email', note.slice(0, 4000), user.email, now()] },
    { sql: 'UPDATE crm_contacts SET last_activity_at=? WHERE id=?', params: [now(), person.id] },
  ]);
  await audit(app.db, user, 'mail.sent', b ? 'booking' : 'mail', b?.id ?? person?.id ?? null, { subject: m.subject, ...(b ? { ref: b.ref } : {}) }, null);
  return c.json({ ok: true, status });
});
