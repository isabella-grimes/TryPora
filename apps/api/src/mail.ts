/**
 * Sending email. Two ways, chosen here so that the rest of the platform does not have to know:
 * - Cloudflare Email Service over its REST API, set up in Admin → Email (works on any server; the API token is stored
 *   encrypted like every other key);
 * - what the server itself was started with: the Worker's send_email binding on Cloudflare, or SMTP from .env.
 * Every attempt leaves a line in email_log: to whom, the subject and what came of it, never the text.
 */
import { safeFetch, type SafeResponse } from '@gracelink/core';
import * as z from 'zod';
import { report } from './monitor';
import type { AppContext, Db } from './platform';
import { appSecretHints, getAppSecret } from './app-secrets';
import { getPrivateSetting, now, setPrivateSetting } from './repo';
import { allowPrivate, rateLimitAllow } from './search';
import { shortId } from './security';
import { getSellSetup } from './selling';

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
export const MAIL_TOKEN = 'cloudflare_email_token';
const KEY = 'mail_setup';

const address = z.string().trim().toLowerCase().max(200).refine((s) => !s || z.email().safeParse(s).success, 'Not an email address');
export const MailSetupSchema = z.object({
  /** send through Cloudflare Email Service */
  enabled: z.boolean().default(false),
  accountId: z.string().trim().toLowerCase().regex(/^([a-f0-9]{32})?$/, 'The account ID has 32 letters and digits').default(''),
  /** on a domain set up under Email Sending in that account */
  from: address.default(''),
  fromName: z.string().trim().max(60).regex(/^[^\r\n<>"]*$/, 'Letters, digits and spaces only').default('GraceLink Travel'),
  /** a mailbox somebody reads: customers answer to it */
  replyTo: address.default(''),
  /** where the team hears about new requests and bookings that need a person */
  staffEmail: address.default(''),
  /** customers get "we have your booking request" */
  customerRequest: z.boolean().default(true),
  staffAlerts: z.boolean().default(true),
  /** confirmation and invoice as PDF in the confirmation email */
  attachPapers: z.boolean().default(true),
});
export type MailSetup = z.infer<typeof MailSetupSchema>;

export async function getMailSetup(db: Db): Promise<MailSetup> {
  const p = MailSetupSchema.safeParse(JSON.parse((await getPrivateSetting(db, KEY)) ?? '{}'));
  return p.success ? p.data : MailSetupSchema.parse({});
}
export const saveMailSetup = (db: Db, s: MailSetup) => setPrivateSetting(db, KEY, JSON.stringify(s));

/** The email was not sent. `retry` false: trying the same again cannot help. */
export class MailError extends Error {
  constructor(message: string, public retry = true) { super(message); }
}

interface Route { via: 'cloudflare' | 'server'; from: string; fromName: string; replyTo?: string; setup: MailSetup }

/** How email leaves this server right now; null when it cannot. */
export async function mailRoute(app: AppContext): Promise<Route | null> {
  const s = await getMailSetup(app.db);
  const replyTo = s.replyTo || undefined;
  if (s.enabled) {
    const ready = s.accountId && s.from && (await appSecretHints(app.db, [MAIL_TOKEN]))[MAIL_TOKEN];
    if (ready) return { via: 'cloudflare', from: s.from, fromName: s.fromName || 'GraceLink Travel', replyTo, setup: s };
  }
  return app.env.EMAIL && app.env.EMAIL_FROM ? { via: 'server', from: app.env.EMAIL_FROM, fromName: s.fromName || 'GraceLink Travel', replyTo, setup: s } : null;
}

// ---------------- Cloudflare ----------------

/** Cloudflare's answers in words that say what to do. The numbers are in its REST API reference. */
const REFUSED: Record<number, [string, boolean]> = {
  10004: ['Cloudflare\'s sending limit for today is reached', true],
  10101: ['Cloudflare does not accept the API token. Create a new one and save it here', true],
  10102: ['The API token may not send email. It needs the permission Account → Email Sending → Edit', true],
  10103: ['This is not an API token that can send email. Create one with the permission Account → Email Sending → Edit', true],
  10105: ['This Cloudflare account cannot use Email Sending', true],
  10200: ['The email is too big', false],
  // also what it says when the sender's domain does not belong to the account
  10202: ['Cloudflare refused the email. Check that the sender\'s domain is set up in this account (Cloudflare → Email Sending) and that the address is right', true],
  10203: ['Email Sending is switched off for this domain in Cloudflare', true],
  10204: ['The sender\'s domain is not set up in this account. In Cloudflare open Email Sending → Onboard Domain', true],
  10205: ['Cloudflare does not send to this address any more, because an earlier email could not be delivered or was marked as spam (Cloudflare → Email Sending → Suppressions)', false],
  10206: ['Cloudflare is still setting up the domain. Try again in a few minutes', true],
  10207: ['Cloudflare has paused email sending for this account. Check your Cloudflare dashboard', true],
  10208: ['On the free Workers plan Cloudflare only sends to addresses you verified there. Sending to customers needs the Workers Paid plan', true],
};

async function cloudflare(app: AppContext, method: 'GET' | 'POST', path: string, accountId: string, token: string, body?: unknown): Promise<any> {
  const base = app.isDev && app.env.DEV_CLOUDFLARE_BASE ? app.env.DEV_CLOUDFLARE_BASE.replace(/\/$/, '') : CLOUDFLARE_API;
  let res: SafeResponse;
  try {
    res = await safeFetch({
      url: `${base}/accounts/${accountId}/email/sending/${path}`, method, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }, { timeoutMs: 20_000, maxBytes: 200_000, retries: method === 'GET' ? 1 : 0, maxRedirects: 0, allowPrivate: allowPrivate(app) });
  } catch { throw new MailError('Cloudflare did not answer'); }
  let j: any = null;
  try { j = JSON.parse(res.text); } catch { /* not JSON */ }
  if (res.status < 400 && j?.success) return j.result;
  const code = Number(j?.errors?.[0]?.code) || 0;
  const known = REFUSED[code];
  if (known) throw new MailError(known[0], known[1]);
  if (res.status === 429) throw new MailError(REFUSED[10004][0]);
  if (res.status === 401 || res.status === 403) throw new MailError('Cloudflare does not accept the API token for this account. Check the account ID, and that the token has the permission Account → Email Sending → Edit');
  if (res.status >= 500) throw new MailError(`Cloudflare had a problem (HTTP ${res.status})`);
  throw new MailError(`Cloudflare refused the request (HTTP ${res.status}${code ? `, code ${code}` : ''})`, code !== 10001);
}

/** Asks Cloudflare for the account's sending limit: proves the account ID and the token without sending anything. */
export async function checkCloudflare(app: AppContext): Promise<{ limit: number | null; sent: number | null; anyone: boolean }> {
  const s = await getMailSetup(app.db);
  const token = await getAppSecret(app, MAIL_TOKEN);
  if (!s.accountId || !token) throw new MailError('Save the account ID and the API token first');
  const r = await cloudflare(app, 'GET', 'limits', s.accountId, token);
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  // anything but "arbitrary" means: only addresses that were verified in Cloudflare
  return { limit: num(r?.quota?.value), sent: num(r?.usage?.sent), anyone: r?.recipient_mode === 'arbitrary' };
}

// ---------------- sending ----------------

export interface Mail { to: string; subject: string; text: string; html: string; attachments?: { filename: string; content: Uint8Array }[] }
export type MailKind = 'requested' | 'confirmed' | 'pending' | 'failed' | 'staff' | 'message' | 'test';
export interface MailMeta { kind: MailKind; booking_id?: string; sent_by?: string }

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Sends one email to one person. Throws a MailError when it was not accepted. */
export async function sendMail(app: AppContext, mail: Mail, meta: MailMeta): Promise<'sent' | 'queued'> {
  const r = await mailRoute(app);
  if (!r) throw new MailError('Email is not set up (Admin → Email)');
  const to = mail.to.trim().toLowerCase(), subject = mail.subject.replace(/\s+/g, ' ').trim().slice(0, 200);
  const files = (mail.attachments ?? []).map((a) => ({ filename: a.filename, content: base64(a.content), type: 'application/pdf', disposition: 'attachment' as const }));
  const log = (status: 'sent' | 'queued' | 'failed', extra: { error?: string; message_id?: string }) => app.db.run(
    'INSERT INTO email_log(id,at,kind,to_email,subject,via,status,error,message_id,booking_id,sent_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    shortId('em'), now(), meta.kind, to, subject, r.via, status, extra.error ?? null, extra.message_id?.slice(0, 200) ?? null, meta.booking_id ?? null, meta.sent_by ?? null);
  try {
    if (!z.email().safeParse(to).success) throw new MailError('Not an email address', false);
    if (r.via === 'server') {
      const sent = await app.env.EMAIL!.send({
        from: { email: r.from, name: r.fromName }, to, subject, text: mail.text, html: mail.html, ...(r.replyTo ? { replyTo: r.replyTo } : {}), ...(files.length ? { attachments: files } : {}),
      }) as { messageId?: string } | undefined;
      await log('sent', { message_id: sent?.messageId });
      return 'sent';
    }
    const res = await cloudflare(app, 'POST', 'send', r.setup.accountId, (await getAppSecret(app, MAIL_TOKEN))!, {
      from: { address: r.from, name: r.fromName }, to, subject, text: mail.text, html: mail.html, ...(r.replyTo ? { reply_to: r.replyTo } : {}), ...(files.length ? { attachments: files } : {}),
    });
    const has = (list: unknown) => Array.isArray(list) && list.length > 0;
    if (has(res?.permanent_bounces)) throw new MailError('The customer\'s mail server refused the address: it probably does not exist', false);
    if (has(res?.suppressed_recipients)) throw new MailError(REFUSED[10205][0], false);
    const status = has(res?.queued) ? 'queued' : 'sent';
    await log(status, { message_id: typeof res?.message_id === 'string' ? res.message_id : undefined });
    return status;
  } catch (e) {
    const why = String((e as Error)?.message || e).replace(/\s+/g, ' ').slice(0, 300);
    await log('failed', { error: why });
    throw e instanceof MailError ? e : new MailError(why);
  }
}

// ---------------- how an email looks ----------------

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Web addresses become links. Works on escaped text, so nothing else in it can become HTML. */
const linked = (escaped: string) => escaped.replace(/https:\/\/(?:(?!&(?:quot|#39|lt|gt);)[^\s<])+/g, (m) => {
  const u = m.replace(/[.,;:!?)]+$/, '');
  return `<a href="${u}" style="color:#1b4fa8">${u}</a>${m.slice(u.length)}`;
});

export interface Letter { lines: string[]; button?: { label: string; url: string }; after?: string[]; locale?: 'en' | 'ar' }

/** The two versions of an email: plain text, and the same words with GraceLink's look. No pictures from the web, so nothing is blocked or tracked. */
export async function letter(app: AppContext, l: Letter): Promise<{ text: string; html: string }> {
  const { company: co } = await getSellSetup(app.db);
  // a company's emails have to name it, with its number and address (UK Companies Act)
  const footer = [co.legalName || co.tradingName, co.companyNumber && `Company number ${co.companyNumber}`, co.address.trim().replace(/\s*\n\s*/g, ', '), co.licences].filter(Boolean);
  const { lines, button, after = [], locale = 'en' } = l;
  const text = ['GraceLink Travel', '', ...lines, ...(button ? [`${button.label}: ${button.url}`] : []), ...after, '', 'GraceLink Travel & Tourism', ...footer].join('\n');
  const dir = locale === 'ar' ? 'rtl' : 'ltr', side = locale === 'ar' ? 'right' : 'left';
  const p = (s: string) => `<p dir="auto" style="margin:0 0 14px;text-align:${side}">${linked(esc(s)).replace(/\n/g, '<br>')}</p>`;
  const html = `<!doctype html><html lang="${locale}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef1f7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#141a2e">
<tr><td style="background:#0e1735;padding:18px 24px;color:#e3bd6b;font-size:19px;font-weight:bold;text-align:${side}">GraceLink Travel</td></tr>
<tr><td dir="${dir}" style="padding:24px 24px 10px">${lines.map(p).join('')}${button ? `<p style="margin:4px 0 20px;text-align:${side}"><a href="${esc(button.url)}" style="display:inline-block;background:#0e1735;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${esc(button.label)}</a></p>` : ''}${after.map(p).join('')}</td></tr>
<tr><td dir="ltr" style="padding:14px 24px 20px;border-top:1px solid #e3e7f0;color:#5d6578;font-size:12px;text-align:${side}">${footer.map(esc).join('<br>')}</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

// ---------------- the team ----------------

export const staffAddress = async (app: AppContext) => (await getMailSetup(app.db)).staffEmail || app.env.OPS_EMAIL || '';

/** At most this many a day, so that customers' emails always have room in the account's daily limit (200 for a new account). */
const STAFF_A_DAY = 60;
/** Would a message to the team go out at all? */
export const staffHears = async (app: AppContext) => (await getMailSetup(app.db)).staffAlerts && !!(await staffAddress(app)) && !!(await mailRoute(app));

/** Tells the team that something new is waiting. Holds no personal details: those stay in the admin panel. Never throws. */
export async function alertStaff(app: AppContext, subject: string, lines: string[], page: string): Promise<void> {
  try {
    const s = await getMailSetup(app.db), to = await staffAddress(app);
    if (!s.staffAlerts || !to || !(await mailRoute(app)) || !(await rateLimitAllow(app, 'mail:staff', STAFF_A_DAY, 86400))) return;
    const url = `${(app.env.PUBLIC_SITE_URL || 'https://trypora.example.invalid').replace(/\/$/, '')}/admin/#${page}`;
    await sendMail(app, { to, subject, ...(await letter(app, { lines, button: { label: 'Open in the admin panel', url } })) }, { kind: 'staff' });
  } catch (e) { report(app, 'Alert to the team by email', e); }
}
