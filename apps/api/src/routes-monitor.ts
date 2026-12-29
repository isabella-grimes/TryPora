/**
 * Admin → Dashboard: everything it shows, in one answer, and the list of errors. Mounted inside adminRoutes, so the
 * session, CSRF and origin checks already ran.
 *
 * The answer is kept for a few seconds, so that several open dashboards cost no more than one.
 */
import { Hono, type Context, type Next } from 'hono';
import * as z from 'zod';
import { localDigits } from './crm';
import { moneyAlerts } from './disputes';
import { healthLights, worst, type State } from './monitor';
import type { AppContext } from './platform';
import { listConnectors, now } from './repo';
import { LIST_STATUS } from './routes-sales';
import { connectorState, systemStatus } from './system';

type Role = 'super_admin' | 'manager' | 'viewer';
type MEnv = { Variables: { app: AppContext; user: { id: string; email: string; role: Role } } };
export const monitorRoutes = new Hono<MEnv>();

const staff = async (c: Context<MEnv>, next: Next) => {
  if (c.get('user').role === 'viewer') return c.json({ error: 'Requires manager role' }, 403);
  await next();
};

const HOUR = 3600_000, DAY = 24 * HOUR;
/** Like every report, days begin at midnight UTC. */
const midnight = (t: number) => Math.floor(t / DAY) * DAY;

// ---------------- what sells ----------------

export interface CurrencySales {
  currency: string;
  /** bookings and money; `yesterday` only until the same time of the day, so that the two can be compared */
  today: [number, number]; yesterday: [number, number];
  week: [number, number]; weekBefore: [number, number];
  month: [number, number]; monthBefore: [number, number];
  /** what is left of the month's sales after paying the suppliers */
  margin: number;
  /** money given back to customers in the last 30 days */
  refunded: number;
  /** the last 30 days, today last */
  days: number[]; counts: number[];
  /** The same daily totals plus the prior 30 days, for chart comparisons by service. */
  trend: { sales: number; count: number; margin: number; flights: number; hotels: number; tours: number }[];
}

/** Confirmed bookings, also the ones cancelled later: the same rule as in the sales reports. Never one sum of several currencies. */
async function sales(app: AppContext, mode: number, t: number): Promise<CurrencySales[]> {
  const today = midnight(t) / DAY, from = (today - 59) * DAY;
  const SOLD = "FROM bookings WHERE test_mode=? AND status IN ('confirmed','cancelled') AND confirmed_at>=? AND confirmed_at<?";
  const [days, early, refunds] = await Promise.all([
    app.db.all<{ d: number; currency: string; n: number; sum: number; margin: number; flights: number; hotels: number; tours: number }>(`SELECT CAST(confirmed_at/${DAY} AS INTEGER) AS d, currency, COUNT(*) AS n, SUM(sell_minor) AS sum, SUM(sell_minor-supplier_minor) AS margin,
      COUNT(CASE WHEN category='flights' THEN 1 END) AS flights,
      COUNT(CASE WHEN category='hotels' THEN 1 END) AS hotels,
      COUNT(CASE WHEN category='tours' THEN 1 END) AS tours ${SOLD} GROUP BY 1, 2`, mode, from, t + DAY),
    app.db.all<{ currency: string; n: number; sum: number }>(`SELECT currency, COUNT(*) AS n, SUM(sell_minor) AS sum ${SOLD} GROUP BY 1`, mode, (today - 1) * DAY, t - DAY + 1),
    app.db.all<{ currency: string; sum: number }>("SELECT p.currency, SUM(p.amount_minor) AS sum FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE b.test_mode=? AND p.kind='refund' AND p.status IN ('succeeded','pending') AND p.created_at>=? GROUP BY 1", mode, (today - 29) * DAY),
  ]);
  return [...new Set(days.map((x) => x.currency))].map((currency) => {
    const mine = days.filter((x) => x.currency === currency);
    const span = (first: number, last: number): [number, number] => mine.filter((x) => x.d >= today - first && x.d <= today - last).reduce<[number, number]>((a, x) => [a[0] + x.n, a[1] + x.sum], [0, 0]);
    const y = early.find((x) => x.currency === currency);
    const of = (i: number) => mine.find((x) => x.d === today - 29 + i);
    return {
      currency, today: span(0, 0), yesterday: [y?.n ?? 0, y?.sum ?? 0] as [number, number], week: span(6, 0), weekBefore: span(13, 7), month: span(29, 0), monthBefore: span(59, 30),
      margin: mine.filter((x) => x.d >= today - 29).reduce((a, x) => a + x.margin, 0), refunded: refunds.find((x) => x.currency === currency)?.sum ?? 0,
      trend: Array.from({ length: 60 }, (_, i) => {
        const v = of(i - 30);
        return { sales: v?.sum ?? 0, count: v?.n ?? 0, margin: v?.margin ?? 0, flights: v?.flights ?? 0, hotels: v?.hotels ?? 0, tours: v?.tours ?? 0 };
      }),
      days: Array.from({ length: 30 }, (_, i) => of(i)?.sum ?? 0), counts: Array.from({ length: 30 }, (_, i) => of(i)?.n ?? 0),
    };
  }).sort((a, b) => b.month[0] - a.month[0] || b.monthBefore[0] - a.monthBefore[0]);
}

// ---------------- what waits for the team ----------------

export interface Todo { id: string; label: string; n: number; href: string; level: 'bad' | 'warn' | 'info' }

async function waiting(app: AppContext, mode: number, t: number): Promise<Todo[]> {
  const [b, money, mail, visa, leads, tasks] = await Promise.all([
    // a tour can wait up to three days for its operator: that is not a problem
    app.db.first<{ requests: number; attention: number; stalled: number }>(`SELECT COUNT(CASE WHEN status='awaiting_payment' AND pay_mode='team' THEN 1 END) AS requests, COUNT(CASE WHEN status='needs_attention' THEN 1 END) AS attention,
      COUNT(CASE WHEN status IN ('booking','authorized') AND updated_at<? AND NOT (category='tours' AND supplier_order_id IS NOT NULL) THEN 1 END) AS stalled
      FROM bookings WHERE test_mode=? AND status IN ('awaiting_payment','needs_attention','booking','authorized')`, t - HOUR / 2, mode),
    moneyAlerts(app, mode),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM mail_retries m JOIN bookings b ON b.id=m.booking_id WHERE b.test_mode=?', mode),
    app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM visa_requests WHERE status='new'"),
    app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM clicks WHERE channel='whatsapp' AND lead_status='new'"),
    app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM crm_activities WHERE kind='task' AND done_at IS NULL AND due_on<=?", new Date(t).toISOString().slice(0, 10)),
  ]);
  const s = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const m = mode ? '&mode=test' : '';
  const list: Todo[] = [
    { id: 'disputes', n: money.disputes.length, label: s(money.disputes.length, 'card dispute needs a reply', 'card disputes need a reply'), href: '/bookings', level: 'bad' },
    { id: 'refunds', n: money.refunds.length, label: s(money.refunds.length, 'refund did not reach the customer', 'refunds did not reach the customer'), href: '/bookings', level: 'bad' },
    { id: 'attention', n: b?.attention ?? 0, label: s(b?.attention ?? 0, 'booking needs attention', 'bookings need attention'), href: `/bookings?status=needs_attention${m}`, level: 'bad' },
    { id: 'stalled', n: b?.stalled ?? 0, label: s(b?.stalled ?? 0, 'booking has not moved for 30 minutes', 'bookings have not moved for 30 minutes'), href: `/bookings?status=booking${m}`, level: 'warn' },
    { id: 'requests', n: b?.requests ?? 0, label: s(b?.requests ?? 0, 'booking request to complete', 'booking requests to complete'), href: `/bookings?status=requested${m}`, level: 'warn' },
    { id: 'visa', n: visa?.n ?? 0, label: s(visa?.n ?? 0, 'new visa or service request', 'new visa and service requests'), href: '/visa', level: 'warn' },
    { id: 'leads', n: leads?.n ?? 0, label: s(leads?.n ?? 0, 'new WhatsApp request for a TryPora fare', 'new WhatsApp requests for TryPora fares'), href: '/own', level: 'warn' },
    { id: 'mail', n: mail?.n ?? 0, label: s(mail?.n ?? 0, 'email could not be delivered yet', 'emails could not be delivered yet'), href: '/email', level: 'warn' },
    { id: 'tasks', n: tasks?.n ?? 0, label: s(tasks?.n ?? 0, 'CRM task is due', 'CRM tasks are due'), href: '/crm', level: 'info' },
  ];
  return list.filter((x) => x.n > 0);
}

// ---------------- how busy the site is ----------------

async function traffic(app: AppContext, mode: number, t: number) {
  const day = midnight(t), first = Math.floor(t / HOUR) - 23;
  const PEOPLE = "SELECT COUNT(DISTINCT ip) AS n FROM visits WHERE kind='page' AND created_at>=? AND created_at<?";
  const [people, before, hours, searches, week] = await Promise.all([
    app.db.first<{ n: number }>(PEOPLE, day, t + 1), app.db.first<{ n: number }>(PEOPLE, day - DAY, t - DAY),
    app.db.all<{ h: number; n: number }>(`SELECT CAST(created_at/${HOUR} AS INTEGER) AS h, COUNT(*) AS n FROM searches WHERE created_at>=? GROUP BY 1`, first * HOUR),
    app.db.first<{ today: number; before: number; none: number; ms: number | null }>('SELECT COUNT(CASE WHEN created_at>=? THEN 1 END) AS today, COUNT(CASE WHEN created_at<? THEN 1 END) AS before, COUNT(CASE WHEN created_at>=? AND result_count=0 THEN 1 END) AS none, AVG(CASE WHEN created_at>=? AND cached=0 THEN duration_ms END) AS ms FROM searches WHERE created_at>=?', day, t - DAY, day, day, day - DAY),
    lastWeek(app, mode, t),
  ]);
  return {
    visitors: [people?.n ?? 0, before?.n ?? 0], searches: [searches?.today ?? 0, searches?.before ?? 0], noResults: searches?.none ?? 0, searchMs: searches?.ms == null ? null : Math.round(searches.ms),
    /** searches in each of the last 24 hours, this one last */
    hours: Array.from({ length: 24 }, (_, i) => hours.find((x) => x.h === first + i)?.n ?? 0), firstHour: first * HOUR,
    week,
  };
}

interface Week { visitors: number; searches: number; started: number; confirmed: number }
/** From visitor to booking in the last seven days. A week of visits is a lot to count, so it is kept for ten minutes. */
async function lastWeek(app: AppContext, mode: number, t: number): Promise<Week> {
  const key = `overview:week:${mode}`, kept = await app.cache.get(key);
  if (kept) return JSON.parse(kept);
  const from = t - 7 * DAY;
  const [people, searches, booked] = await Promise.all([
    app.db.first<{ n: number }>("SELECT COUNT(DISTINCT ip) AS n FROM visits WHERE kind='page' AND created_at>=?", from),
    app.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM searches WHERE created_at>=?', from),
    app.db.first<{ started: number; confirmed: number }>("SELECT COUNT(*) AS started, COUNT(CASE WHEN status IN ('confirmed','cancelled') AND confirmed_at IS NOT NULL THEN 1 END) AS confirmed FROM bookings WHERE test_mode=? AND created_at>=?", mode, from),
  ]);
  const week: Week = { visitors: people?.n ?? 0, searches: searches?.n ?? 0, started: booked?.started ?? 0, confirmed: booked?.confirmed ?? 0 };
  await app.cache.put(key, JSON.stringify(week), 600);
  return week;
}

// ---------------- what goes wrong ----------------

const ERROR_COLS = 'id, source, place, message, booking_id, count, first_at, last_at, solved_at, solved_by';

async function errors(app: AppContext, t: number) {
  const first = Math.floor(t / HOUR) - 23;
  const [open, latest, hours] = await Promise.all([
    app.db.first<Record<'server' | 'website' | 'today', number>>(`SELECT COUNT(CASE WHEN source<>'website' THEN 1 END) AS server, COUNT(CASE WHEN source='website' THEN 1 END) AS website, COUNT(CASE WHEN source<>'website' AND last_at>=? THEN 1 END) AS today FROM app_errors WHERE solved_at IS NULL`, t - DAY),
    app.db.all(`SELECT ${ERROR_COLS} FROM app_errors WHERE solved_at IS NULL ORDER BY last_at DESC LIMIT 5`),
    app.db.all<{ hour: number; n: number }>('SELECT hour, SUM(n) AS n FROM app_error_hours WHERE hour>=? GROUP BY hour', first),
  ]);
  return {
    /** open ones, and how many of them happened in the last 24 hours; the website's are counted apart, because anybody can send those */
    open: open?.server ?? 0, today: open?.today ?? 0, website: open?.website ?? 0, latest, hours: Array.from({ length: 24 }, (_, i) => hours.find((x) => x.hour === first + i)?.n ?? 0),
  };
}

async function suppliers(app: AppContext, t: number) {
  const [rows, stats] = await Promise.all([
    listConnectors(app.db),
    app.db.all<{ connector_id: string; calls: number; errors: number; ms: number | null; slow: number }>('SELECT connector_id, COUNT(*) AS calls, COUNT(CASE WHEN error IS NOT NULL OR status>=400 THEN 1 END) AS errors, AVG(duration_ms) AS ms, COUNT(CASE WHEN duration_ms>3000 THEN 1 END) AS slow FROM provider_logs WHERE created_at>=? GROUP BY connector_id', t - DAY),
  ]);
  const list = rows.filter((r) => r.enabled).map((r) => ({ id: r.id, name: r.name, category: r.category, href: `/connectors/${r.id}`, state: connectorState(r) as State, message: r.health_message, checked: r.health_checked_at }));
  if (stats.some((s) => s.connector_id === 'stripe')) list.push({ id: 'stripe', name: 'Stripe', category: 'payments', href: '/payments', state: 'ok', message: null, checked: null });
  return list.map((r) => { const s = stats.find((x) => x.connector_id === r.id); return { ...r, calls: s?.calls ?? 0, errors: s?.errors ?? 0, ms: s?.ms == null ? null : Math.round(s.ms), slow: s?.slow ?? 0 }; })
    .sort((a, b) => b.calls - a.calls);
}

// ---------------- the answer ----------------

/** Real bookings are shown as soon as there is one; before that, the ones made with test keys. */
async function modes(app: AppContext) {
  const r = await app.db.all<{ test: number; n: number }>('SELECT test_mode AS test, COUNT(*) AS n FROM bookings GROUP BY test_mode');
  return { live: r.find((x) => !x.test)?.n ?? 0, test: r.find((x) => x.test)?.n ?? 0 };
}

const defaultMode = (have: { live: number; test: number }) => (have.live || !have.test ? 'live' : 'test');

async function overview(app: AppContext, asked: string | undefined, viewer: boolean) {
  const t = now(), have = await modes(app);
  const mode = asked === 'live' || asked === 'test' ? asked : defaultMode(have), m = mode === 'test' ? 1 : 0;
  const [parts, lights, sold, todo, visits, wrong, connections, bookings, activity] = await Promise.all([
    systemStatus(app), healthLights(app, t), sales(app, m, t), waiting(app, m, t), traffic(app, m, t), errors(app, t), suppliers(app, t),
    app.db.all(`SELECT id, ref, ${LIST_STATUS} AS status, category, summary, lead_name, currency, sell_minor, created_at FROM bookings WHERE test_mode=? ORDER BY created_at DESC LIMIT 6`, m),
    // who changed what is for managers, as under Users & audit
    viewer ? [] : app.db.all('SELECT id, user_email, action, target_type, target_id, created_at FROM audit_log WHERE action<>\'auth.login\' ORDER BY id DESC LIMIT 6'),
  ]);
  return { at: t, mode, modes: have, system: { state: worst(parts.map((p) => p.state)), parts }, lights, sales: sold, todo, traffic: visits, errors: wrong, suppliers: connections, bookings, activity };
}

/** seconds */
const KEEP = 15;

monitorRoutes.get('/overview', async (c) => {
  const app = c.get('app'), viewer = c.get('user').role === 'viewer';
  const asked = c.req.query('mode'), key = `overview:${viewer ? 'v' : 'm'}:${asked === 'live' || asked === 'test' ? asked : ''}`;
  const kept = c.req.query('fresh') ? null : await app.cache.get(key);
  c.header('content-type', 'application/json; charset=utf-8');
  if (kept) return c.body(kept);
  const text = JSON.stringify(await overview(app, asked, viewer));
  await app.cache.put(key, text, KEEP);
  return c.body(text);
});

/** Only how things are and what waits, for the light and the menu that are on every page. */
monitorRoutes.get('/overview/light', async (c) => {
  const app = c.get('app'), key = 'overview:light', t = now();
  const kept = await app.cache.get(key);
  if (kept) return c.json(JSON.parse(kept));
  const have = await modes(app), mode = defaultMode(have);
  const [parts, todo, open] = await Promise.all([systemStatus(app), waiting(app, mode === 'test' ? 1 : 0, t), app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM app_errors WHERE solved_at IS NULL AND source<>'website' AND last_at>=?", t - DAY)]);
  const not = parts.filter((p) => p.state === 'bad' || p.state === 'warn');
  const light = { state: worst(parts.map((p) => p.state)), parts: not.map(({ id, label, state }) => ({ id, label, state })), errors: open?.n ?? 0, mode, todo };
  await app.cache.put(key, JSON.stringify(light), KEEP);
  return c.json(light);
});

// ---------------- finding something quickly (Ctrl+K) ----------------

const like = (q: string) => `%${q.replace(/[\\%_]/g, (x) => '\\' + x)}%`;

/** The newest bookings and customers that match, live and test. A page of its own shows all of them. */
monitorRoutes.get('/find', async (c) => {
  const app = c.get('app'), q = (c.req.query('q') || '').trim().slice(0, 80), digits = localDigits(q);
  if (q.length < 2) return c.json({ bookings: [], contacts: [] });
  const l = like(q), phone = digits.length >= 4 && !/[a-z]/i.test(q);
  const [bookings, contacts] = await Promise.all([
    app.db.all(`SELECT id, ref, ${LIST_STATUS} AS status, category, summary, lead_name, test_mode FROM bookings WHERE ref LIKE ? ESCAPE '\\' OR supplier_ref LIKE ? ESCAPE '\\' OR lead_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 6`, l, l, l, l),
    app.db.all(`SELECT id, name, email, city FROM crm_contacts WHERE name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'${phone ? ' OR phone_key LIKE ?' : ''} ORDER BY last_activity_at DESC LIMIT 6`, l, l, ...(phone ? [`%${digits}%`] : [])),
  ]);
  return c.json({ bookings, contacts });
});

// ---------------- the errors ----------------

/** `before`: the last error of the page before, as time.id */
const ErrorsQ = z.object({ source: z.enum(['server', 'job', 'website']).optional(), show: z.enum(['open', 'solved']).default('open'), before: z.string().regex(/^\d{1,15}\.\w{1,40}$/).optional() });

monitorRoutes.get('/errors', async (c) => {
  const p = ErrorsQ.safeParse(c.req.query());
  if (!p.success) return c.json({ error: 'Invalid query' }, 400);
  const app = c.get('app'), where = [`solved_at IS ${p.data.show === 'solved' ? 'NOT ' : ''}NULL`], args: unknown[] = [];
  if (p.data.source) { where.push('source=?'); args.push(p.data.source); }
  if (p.data.before) { const [at, id] = p.data.before.split('.'); where.push('(last_at<? OR (last_at=? AND id>?))'); args.push(Number(at), Number(at), id); }
  const [rows, counts] = await Promise.all([
    app.db.all(`SELECT ${ERROR_COLS}${c.get('user').role === 'viewer' ? '' : ', detail'} FROM app_errors WHERE ${where.join(' AND ')} ORDER BY last_at DESC, id LIMIT 51`, ...args),
    app.db.all<{ source: string; n: number }>('SELECT source, COUNT(*) AS n FROM app_errors WHERE solved_at IS NULL GROUP BY source'),
  ]);
  return c.json({ errors: rows.slice(0, 50), more: rows.length > 50, counts: Object.fromEntries(counts.map((x) => [x.source, x.n])) });
});

monitorRoutes.put('/errors/:id', staff, async (c) => {
  const app = c.get('app'), p = z.object({ solved: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const r = await app.db.run('UPDATE app_errors SET solved_at=?, solved_by=? WHERE id=?', p.data.solved ? now() : null, p.data.solved ? c.get('user').email : null, c.req.param('id'));
  return r.changes ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
});

/** `until`: the newest one on the page, so that an error nobody has seen yet stays open. */
monitorRoutes.post('/errors/solve-all', staff, async (c) => {
  const p = z.object({ until: z.number().int().positive(), source: z.enum(['server', 'job', 'website']).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: 'Invalid input' }, 400);
  const r = await c.get('app').db.run(`UPDATE app_errors SET solved_at=?, solved_by=? WHERE solved_at IS NULL AND last_at<=?${p.data.source ? ' AND source=?' : ''}`, now(), c.get('user').email, p.data.until, ...(p.data.source ? [p.data.source] : []));
  return c.json({ solved: r.changes });
});
