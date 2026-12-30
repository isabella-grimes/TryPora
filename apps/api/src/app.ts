/** Runtime-independent Hono application. */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { routePath } from 'hono/route';
import { bodyLimit } from 'hono/body-limit';
import type { AppContext } from './platform';
import { publicRoutes } from './routes-public';
import { adminRoutes, runHealthCheck } from './routes-admin';
import { checkoutRoutes } from './routes-checkout';
import { backupIfDue } from './backups';
import { refreshRates } from './exchange';
import { pruneMonitoring, report, saveHealth, step } from './monitor';
import { checkOperations } from './operations';
import { bookingHousekeeping, retryMail } from './booking';
import { syncCrm } from './crm';
import { systemStatus } from './system';
import { pruneVisits } from './visitor';
import { VisaSetupSchema } from '@trypora/core';
import { MAX_PICTURE_BYTES } from './passports';
import { BuiltinDuffelSchema, BuiltinDuffelStaysSchema, BuiltinLiteApiFlightsSchema, BuiltinLiteApiHotelsSchema, BuiltinViatorSchema, createConnector, getContent, getSettings, listConnectors, now } from './repo';

type HEnv = { Variables: { app: AppContext } };

let seeded = false;
/** Make sure the built-in booking suppliers exist (switched off until their key is saved). */
export async function ensureSeed(app: AppContext) {
  if (seeded) return;
  const rows = await listConnectors(app.db);
  // Duffel and LiteAPI (flights and hotels) and Viator (tours): seeded switched off until a key is saved
  for (const [builtin, id, schema] of [['duffel', 'duffel_main', BuiltinDuffelSchema], ['duffel_stays', 'duffel_stays_main', BuiltinDuffelStaysSchema], ['liteapi_flights', 'liteapi_flights_main', BuiltinLiteApiFlightsSchema], ['liteapi_hotels', 'liteapi_hotels_main', BuiltinLiteApiHotelsSchema], ['viator', 'viator_main', BuiltinViatorSchema]] as const) {
    if (!rows.some((r) => r.kind === 'builtin' && r.builtin === builtin)) {
      try {
        await createConnector(app.db, { id, kind: 'builtin', builtin, definition: schema.parse({}), enabled: false, note: 'seeded built-in adapter' });
      } catch (error) {
        // Another Worker can finish the same atomic seed between the read and insert.
        const inserted = await app.db.first('SELECT id FROM connectors WHERE id=? AND kind=? AND builtin=?', id, 'builtin', builtin);
        if (!inserted) throw error;
      }
    }
  }
  seeded = true;
}

export function createApp(getApp: (c: any) => AppContext) {
  const app = new Hono<HEnv>();

  app.use('*', async (c, next) => {
    const ctx = getApp(c);
    c.set('app', ctx);
    await ensureSeed(ctx);
    await next();
    c.header('x-content-type-options', 'nosniff');
    c.header('x-frame-options', 'DENY');
    c.header('referrer-policy', c.res.headers.get('referrer-policy') || 'strict-origin-when-cross-origin');
    c.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    // a route that serves HTML (e.g. an invoice) sets its own, still restrictive, policy
    if (!c.res.headers.get('content-security-policy')) c.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  });

  // Cross-origin access only for explicitly configured site origins (same-origin via the Pages proxy needs none).
  app.use('/api/*', async (c, next) => {
    const env = c.get('app').env;
    const origins = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!origins.length) return next();
    return cors({ origin: origins, credentials: true, allowHeaders: ['content-type', 'x-csrf-token', 'idempotency-key', 'cf-turnstile-response'], allowMethods: ['GET', 'POST', 'PUT', 'DELETE'], maxAge: 600 })(c, next);
  });

  // Request size limits (also bounds the work zod does on untrusted input)
  const tooLarge = (c: any) => c.json({ error: 'Request body too large' }, 413);
  const adminLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  const publicLimit = bodyLimit({ maxSize: 64 * 1024, onError: tooLarge });
  const webhookLimit = bodyLimit({ maxSize: 512 * 1024, onError: tooLarge });
  const pictureLimit = bodyLimit({ maxSize: MAX_PICTURE_BYTES + 4096, onError: tooLarge });
  app.use('/api/*', (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (path.startsWith('/api/admin/')) return adminLimit(c, next);
    if (path === '/api/payments/stripe/webhook') return webhookLimit(c, next);
    if (path === '/api/booking/passport') return pictureLimit(c, next);
    return publicLimit(c, next);
  });

  app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));
  app.route('/api', publicRoutes);
  app.route('/api', checkoutRoutes);
  app.route('/api/admin', adminRoutes);

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((err, c) => {
    // the route as it is written, not the address: that can hold a booking reference
    report(c.get('app'), `${c.req.method} ${routePath(c, -1)}`, err);
    return c.json({ error: 'Internal error' }, 500);
  });
  return app;
}

/** The work done every 15 minutes. One part that fails is reported (monitor.ts) and does not stop the others. */
export async function scheduled(app: AppContext) {
  const started = Date.now();
  await ensureSeed(app);
  app.defer(backupIfDue(app)); // takes a while, and nothing below waits for it
  const settings = await getSettings(app.db);
  await step(app, 'Exchange rates', () => refreshRates(app.db, settings));
  await step(app, 'Bookings in progress', () => bookingHousekeeping(app));
  await step(app, 'Emails to send again', () => retryMail(app));
  await step(app, 'Alerts to the team', () => checkOperations(app));
  await step(app, 'Supplier and partner checks', () => checkConnectors(app));
  await step(app, 'Deleting old personal details', async () => {
    // visa applications: the travellers' details go some days after the trip
    const visa = VisaSetupSchema.safeParse(await getContent(app.db, 'visa_setup'));
    const tripBefore = new Date(now() - (visa.success ? visa.data.global.retentionDays : 60) * 86400_000).toISOString().slice(0, 10);
    await app.db.run('UPDATE visa_requests SET travellers_enc=NULL WHERE travellers_enc IS NOT NULL AND COALESCE(departure_date, travel_date)<?', tripBefore);
    await pruneVisits(app);
  });
  await step(app, 'Customer list', () => syncCrm(app));
  await step(app, 'Deleting old logs', async () => {
    const cutoff = now() - settings.logRetentionDays * 86400_000;
    await app.db.batch([
      { sql: 'DELETE FROM checkout_attempts WHERE expires_at<?', params: [now()] },
      { sql: 'DELETE FROM provider_logs WHERE created_at<?', params: [cutoff] },
      { sql: 'DELETE FROM email_log WHERE at<?', params: [cutoff] },
      { sql: 'DELETE FROM search_results WHERE expires_at<?', params: [now()] },
      { sql: 'DELETE FROM rate_counters WHERE expires_at<?', params: [now()] },
      { sql: 'DELETE FROM sessions WHERE expires_at<?', params: [now()] },
      { sql: 'DELETE FROM login_challenges WHERE expires_at<?', params: [now()] },
    ]);
    await pruneMonitoring(app, settings.logRetentionDays);
  });
  await step(app, 'System check', async () => saveHealth(app, await systemStatus(app, { atWork: true }), Date.now() - started));
}

/** Whether each supplier and partner works: from what its real calls did in the last half hour, else from a test call. */
async function checkConnectors(app: AppContext) {
  const stats = await app.db.all<{ connector_id: string; calls: number; errors: number; avg_ms: number }>(
    'SELECT connector_id, COUNT(*) AS calls, SUM(CASE WHEN error IS NOT NULL OR status>=400 THEN 1 ELSE 0 END) AS errors, AVG(duration_ms) AS avg_ms FROM provider_logs WHERE created_at>? GROUP BY connector_id', now() - 30 * 60_000);
  for (const row of await listConnectors(app.db)) {
    if (!row.enabled) continue;
    const s = stats.find((x) => x.connector_id === row.id);
    if (s && s.calls >= 5) {
      const rate = s.errors / s.calls;
      const status = rate > 0.5 ? 'down' : rate > 0.1 || s.avg_ms > 5000 ? 'degraded' : 'healthy';
      await app.db.run('UPDATE connectors SET health_status=?, health_message=?, health_checked_at=? WHERE id=?', status, `${s.calls} calls, ${Math.round(rate * 100)}% errors, avg ${Math.round(s.avg_ms)} ms (last 30 min)`, now(), row.id);
    } else {
      await step(app, `Test call to ${row.name}`, () => runHealthCheck(app, row));
    }
  }
}
