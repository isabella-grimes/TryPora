/**
 * The parts GraceLink is made of, and whether each one works right now, in words that say what to do. Shown on
 * Admin → Dashboard, and saved every 15 minutes (monitor.ts) for the row of the last 24 hours.
 *
 * Nothing here calls another service: it reads what the last real calls, the test calls every 15 minutes, the last backup
 * and so on have left behind. So it costs nothing and is safe to ask for again and again.
 */
import { SUPPLIER_CATALOG, VisaSetupSchema } from '@gracelink/core';
import { backupRunning, getBackupSetup, getBackupState } from './backups';
import { exchangeStatus } from './exchange';
import { protectionState } from './human';
import { mailRoute } from './mail';
import { lastHealth, worst, type State } from './monitor';
import type { AppContext } from './platform';
import { getContent, getSettings, listConnectors, now, type ConnectorRow } from './repo';
import { loadOwnBooking } from './search';
import { getSellSetup, supplierTakesCards } from './selling';
import { stripeStatus } from './stripe';
import { hasTamreerCredentials } from './tamreer';

export interface Part {
  id: string;
  label: string;
  /** ok works; warn works, but look at it; bad does not work; off not set up, or not needed */
  state: State;
  text: string;
  /** the admin page to go to */
  href?: string;
  /** not set up yet, and the platform is better with it */
  missing?: boolean;
}

const HOUR = 3600_000, GB = 1024 ** 3;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const size = (bytes: number) => (bytes >= GB ? `${(bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1)} GB` : bytes >= 1024 ** 2 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const ago = (at: number, t: number) => { const m = Math.max(0, Math.round((t - at) / 60_000)); return m < 1 ? 'just now' : m < 60 ? `${plural(m, 'minute')} ago` : m < 48 * 60 ? `${plural(Math.round(m / 60), 'hour')} ago` : `${plural(Math.round(m / 1440), 'day')} ago`; };

const HEALTH: Record<string, State> = { healthy: 'ok', degraded: 'warn', down: 'bad' };
/** A supplier or partner as its last calls left it. */
export const connectorState = (r: Pick<ConnectorRow, 'health_status'>): State => HEALTH[r.health_status ?? ''] ?? 'ok';

function connections(rows: ConnectorRow[], t: number): Part[] {
  const text = (r: ConnectorRow) => `${{ ok: r.health_checked_at ? 'Works.' : 'Switched on. The first check comes within 15 minutes.', warn: 'Slow, or some calls fail.', bad: 'Does not answer: searches go on without it.', off: '' }[connectorState(r)]}${r.health_message ? ` ${r.health_message.replace(/\.$/, '')}.` : ''}${r.health_checked_at ? ` Checked ${ago(r.health_checked_at, t)}.` : ''}`;
  const on = rows.filter((r) => r.enabled), suppliers = on.filter((r) => r.kind === 'builtin'), partners = on.filter((r) => r.kind !== 'builtin');
  const out: Part[] = suppliers.map((r) => ({ id: `connector:${r.id}`, label: r.name, state: connectorState(r), text: text(r), href: '/suppliers' }));
  if (!suppliers.length) out.push({ id: 'suppliers', label: 'Direct selling', state: 'off', text: `No supplier is switched on (${SUPPLIER_CATALOG.filter((s) => s.status === 'built_in').map((s) => s.name).join(', ')}), so customers cannot book on your site.`, href: '/suppliers', missing: true });
  if (partners.length) {
    const bad = partners.filter((r) => connectorState(r) !== 'ok');
    out.push({ id: 'partners', label: 'Partners', state: worst(partners.map(connectorState)), href: '/partners', text: bad.length ? `${bad.map((r) => `${r.name}: ${text(r)}`).join(' ')}` : `${plural(partners.length, 'connection works', 'connections work')}.` });
  }
  return out;
}

async function selling(app: AppContext): Promise<Part[]> {
  const [setup, stripe, own] = await Promise.all([getSellSetup(app.db), stripeStatus(app), loadOwnBooking(app)]);
  const whatsapp: Part = own.whatsapp
    ? { id: 'whatsapp', label: 'WhatsApp', state: 'ok', text: `Requests go to ${own.whatsapp}.`, href: '/content/contacts' }
    : { id: 'whatsapp', label: 'WhatsApp', state: 'warn', text: 'No number is set, so customers cannot send you their requests.', href: '/content/contacts' };
  if (!setup.enabled) return [{ id: 'payments', label: 'Online booking', state: 'off', text: 'Switched off: customers can search, but not book on your site.', href: '/selling', missing: true }, whatsapp];
  if (setup.checkout.mode === 'request') {
    return [own.whatsapp
      ? { id: 'payments', label: 'Online booking', state: 'ok', text: 'Customers send their booking to your WhatsApp. No card payment is taken.', href: '/selling' }
      : { id: 'payments', label: 'Online booking', state: 'bad', text: 'Customers send their booking to WhatsApp, but no WhatsApp number is set.', href: '/content/contacts' }, whatsapp];
  }
  const viaSupplier = await supplierTakesCards(app);
  const pay: Part = stripe.ready
    ? { id: 'payments', label: 'Card payments', state: stripe.mode === 'test' ? 'warn' : 'ok', text: stripe.mode === 'test' ? 'Stripe is connected with test keys: no real money is taken.' : 'Stripe is connected with live keys.', href: '/payments' }
    : viaSupplier ? { id: 'payments', label: 'Card payments', state: 'ok', text: 'The supplier takes the card. Your own Stripe account is not connected.', href: '/payments' }
    : { id: 'payments', label: 'Card payments', state: 'bad', text: `Customers cannot pay: ${stripe.secretKey ? 'the webhook secret of Stripe is missing' : 'Stripe is not connected'}.`, href: '/payments' };
  return [pay, whatsapp];
}

async function email(app: AppContext, t: number): Promise<Part> {
  const label = 'Email', href = '/email';
  const [route, last, waiting] = await Promise.all([
    mailRoute(app),
    app.db.all<{ status: string; error: string | null; at: number }>('SELECT status, error, at FROM email_log WHERE at>? ORDER BY at DESC LIMIT 200', t - 24 * HOUR),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM mail_retries'),
  ]);
  if (!route) return { id: 'mail', label, state: 'off', text: 'Not connected: customers get no emails, and your team gets no alerts.', href, missing: true };
  const failed = last.filter((m) => m.status === 'failed').length, later = waiting?.n ? ` ${plural(waiting.n, 'email')} will be sent again.` : '';
  // the newest one says whether it works now; older failures only that it did not
  if (last[0]?.status === 'failed') return { id: 'mail', label, state: failed > 2 && failed === last.length ? 'bad' : 'warn', text: `The last email could not be sent: ${(last[0].error ?? 'no reason given').replace(/\.$/, '')}.${later}`, href };
  return { id: 'mail', label, state: failed ? 'warn' : 'ok', text: `${last.length ? `${plural(last.length - failed, 'email')} sent in the last 24 hours${failed ? `, ${failed} not` : ''}.` : 'Connected. No email in the last 24 hours.'}${later}`, href };
}

async function backups(app: AppContext, t: number): Promise<Part[]> {
  if (!app.backups) return [];
  const label = 'Backups', href = '/backups';
  const [s, st] = await Promise.all([getBackupSetup(app.db), getBackupState(app.db)]);
  const last = st.last ? `The last one is from ${ago(st.last.at, t)}, ${size(st.last.bytes)}` : '';
  if (!s.address || !s.publicKey || !s.on) return [{ id: 'backups', label, state: 'off', text: `${s.address && s.publicKey ? 'Switched off.' : 'Not connected to Cloudflare R2 yet.'} ${last ? `${last}.` : 'There is no copy of your data outside this server.'}`, href, missing: true }];
  if (backupRunning()) return [{ id: 'backups', label, state: 'ok', text: 'One is being made now.', href }];
  if (st.error) return [{ id: 'backups', label, state: 'bad', text: `The last one did not work: ${st.error.replace(/\.$/, '')}. ${last ? `${last}.` : ''}`.trim(), href }];
  if (!st.last) return [{ id: 'backups', label, state: 'ok', text: 'Switched on. The first one is made tonight.', href }];
  // one a night: after 26 hours it is late, after two days something is wrong
  const age = t - st.last.at;
  return [{ id: 'backups', label, state: age > 48 * HOUR ? 'bad' : age > 26 * HOUR ? 'warn' : 'ok', text: `${last}, and it was checked.`, href }];
}

async function visaCheck(app: AppContext, t: number): Promise<Part[]> {
  const p = VisaSetupSchema.safeParse(await getContent(app.db, 'visa_setup'));
  if (!p.success || !p.data.enabled || !p.data.tamreer.enabled) return [];
  const label = 'KSA visa check', href = '/visa';
  if (!(await hasTamreerCredentials(app.db))) return [{ id: 'visa', label, state: 'warn', text: 'Switched on, but the Tamreer App ID and App Key are missing.', href }];
  const r = await app.db.first<{ n: number; failed: number }>('SELECT COUNT(*) AS n, COUNT(CASE WHEN http_status IS NULL OR http_status>=500 OR http_status IN (401,403) THEN 1 END) AS failed FROM visa_checks WHERE created_at>?', t - 24 * HOUR);
  const n = r?.n ?? 0, failed = r?.failed ?? 0;
  return [{ id: 'visa', label, state: failed && failed === n ? 'bad' : failed ? 'warn' : 'ok', text: n ? `${plural(n, 'check')} in the last 24 hours${failed ? `, ${failed} without an answer` : ''}.${p.data.tamreer.environment === 'test' ? ' Test environment.' : ''}` : 'Connected. No checks in the last 24 hours.', href }];
}

async function server(app: AppContext, t: number, atWork: boolean): Promise<Part[]> {
  const out: Part[] = [], last = await lastHealth(app), s = app.server?.(), label = 'Automatic work';
  if (atWork) out.push({ id: 'jobs', label, state: 'ok', text: 'Running now.' });
  else if (!last) out.push({ id: 'jobs', label, state: 'ok', text: 'The first run comes within 15 minutes.' });
  else if (t - last.at <= 40 * 60_000) out.push({ id: 'jobs', label, state: 'ok', text: `Ran ${ago(last.at, t)}${last.ms >= 1000 ? `, in ${(last.ms / 1000).toFixed(0)} seconds` : ''}. It runs every 15 minutes.` });
  // after a longer break the work starts again a minute after the server does
  else if (s && t - s.started < 3 * 60_000) out.push({ id: 'jobs', label, state: 'ok', text: 'The server has just started. The first run comes within a minute.' });
  else out.push({ id: 'jobs', label, state: 'bad', text: `Has not run since ${ago(last.at, t)}. It should run every 15 minutes: ${s ? 'restart the server' : "look at the Worker's cron trigger on Cloudflare"}.` });
  if (!s) return out;
  if (s.disk) {
    const { free, total, database } = s.disk;
    const state: State = free < GB / 2 ? 'bad' : free < 2 * GB || free / total < 0.05 ? 'warn' : 'ok';
    out.push({ id: 'disk', label: 'Server storage', state, text: `${size(free)} free of ${size(total)}. The database takes ${size(database)}.${state === 'ok' ? '' : ' Make room soon: without it, bookings cannot be saved.'}` });
  }
  if (s.site) out.push({ id: 'site', label: 'Website pages', state: s.site.ok === false ? 'warn' : 'ok', href: '/settings', text: s.site.building ? 'Being built again now.' : s.site.ok === false ? `The last build did not work (${ago(s.site.at, t)}), so visitors still see the pages from before.` : s.site.at ? `Built ${ago(s.site.at, t)}.` : 'Online.' });
  return out;
}

/** Every part, the most important first. `atWork`: asked by the 15-minute work itself. */
export async function systemStatus(app: AppContext, o: { atWork?: boolean } = {}): Promise<Part[]> {
  const t = now(), settings = await getSettings(app.db);
  const [srv, sell, rows, mail, copies, visa, rates, bots] = await Promise.all([
    server(app, t, !!o.atWork), selling(app), listConnectors(app.db), email(app, t), backups(app, t), visaCheck(app, t), exchangeStatus(app.db, settings), protectionState(app),
  ]);
  const { forms, login, provenAt } = bots.setup;
  return [
    ...srv, ...sell, ...connections(rows, t), mail, ...copies,
    bots.off ? { id: 'protection', label: 'Bot protection', state: 'off', text: 'Switched off in the server\'s settings (BOT_CHECK).', href: '/protection' }
      : provenAt && (forms || login) ? { id: 'protection', label: 'Bot protection', state: 'ok', text: `Protects ${forms && login ? 'the forms and the sign-in' : forms ? 'the forms' : 'the sign-in'}.`, href: '/protection' }
      : { id: 'protection', label: 'Bot protection', state: 'off', text: 'Not switched on: robots can fill in your forms.', href: '/protection', missing: true },
    ...visa,
    !settings.autoRates ? { id: 'rates', label: 'Exchange rates', state: 'ok', text: 'You set them yourself in Settings.', href: '/settings' }
      : rates.active ? { id: 'rates', label: 'Exchange rates', state: 'ok', text: `Updated ${ago(rates.last!.fetched, t)}.`, href: '/settings' }
      : { id: 'rates', label: 'Exchange rates', state: 'warn', text: `${rates.last ? `Not updated since ${ago(rates.last.fetched, t)}` : 'Not fetched yet'}: the rates from Settings are used.`, href: '/settings' },
  ] satisfies Part[];
}
