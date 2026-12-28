/**
 * GraceLink on your own Linux server (Docker, see deploy/server/). The same Hono app as the
 * Cloudflare Worker, with:
 * - a SQLite file (node:sqlite) in DATA_DIR instead of D1, migrations applied at start;
 * - an in-memory cache and rate limits (one process);
 * - the 15-minute job on a timer instead of a cron trigger;
 * - outbound connections checked again when they are made (outbound.ts), so a provider host that resolves
 *   to a private or internal address is refused even if its DNS changes after the first check;
 * - the visitor IP taken only from X-Real-IP, which Caddy sets (client headers are dropped);
 * - visitors' approximate location looked up in a database file here (geo-ip.ts), never at a service;
 * - the public site built here from the CMS into SITE_DIR, which Caddy serves: at start, every
 *   SITE_REBUILD_HOURS hours, and from the admin's "Rebuild site" button;
 * - every night a locked copy of the database in Cloudflare R2, when that is set up in the admin (backup/).
 *
 * Settings come from the environment (deploy/server/.env); there is no .dev.vars here.
 */
import { smtpBinding } from './mail';
import { serve } from '@hono/node-server';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { setGlobalDispatcher } from 'undici';
import { createApp, scheduled } from '../src/app';
import { report } from '../src/monitor';
import { warmPdf } from '../src/pdf';
import { MemoryCache, type AppContext, type Env } from '../src/platform';
import { NodeDb } from '../dev/node-db';
import { backupEngine } from './backup/engine';
import { startGeo } from './geo-ip';
import { outbound } from './outbound';

const vars = process.env as Record<string, string | undefined>;
const ROOT = join(import.meta.dirname, '..', '..', '..');
const STARTED = Date.now();
const PORT = Number(vars.PORT || 8787);
const DATA_DIR = vars.DATA_DIR || join(ROOT, 'data');
const SITE_DIR = vars.SITE_DIR || '';
const REBUILD_HOURS = Number(vars.SITE_REBUILD_HOURS ?? 24);

for (const k of ['ENCRYPTION_KEY', 'SETUP_TOKEN', 'IP_HASH_SALT', 'PUBLIC_SITE_URL']) {
  if (!vars[k]) { console.error(`Missing ${k}. Run deploy/server/setup.sh, or set it in deploy/server/.env.`); process.exit(1); }
}

// Outbound guard at connect time (see the header). DEV_ALLOW_PRIVATE_NETWORK=1 turns it off for tests.
const net = vars.DEV_ALLOW_PRIVATE_NETWORK === '1' ? null : outbound();
if (net) setGlobalDispatcher(net.agent);

mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = join(DATA_DIR, 'gracelink.sqlite');
const db = new NodeDb(DB_FILE);
db.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');

const env = { ...vars, EMAIL: smtpBinding(vars), ENVIRONMENT: vars.ENVIRONMENT || 'production' } as unknown as Env;

// ---------- public site build ----------
let building: Promise<{ ok: boolean; message: string }> | null = null;
const lastBuild: { at: number; ok: boolean | null } = { at: 0, ok: null };

function runBuild(): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('npm', ['run', 'build', '--workspace', '@gracelink/web'], {
      cwd: ROOT,
      env: { ...process.env, SITE_URL: vars.PUBLIC_SITE_URL, API_BUILD_URL: `http://127.0.0.1:${PORT}`, ASTRO_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    const keep = (b: Buffer) => { tail = (tail + b.toString()).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('close', (code) => {
      if (code !== 0) return resolve({ ok: false, message: `site build exited with ${code}: ${tail.slice(-800)}` });
      try {
        publish(join(ROOT, 'apps', 'web', 'dist'));
        resolve({ ok: true, message: `site built in ${Math.round((Date.now() - started) / 1000)} s` });
      } catch (e) {
        resolve({ ok: false, message: `publishing the site failed: ${(e as Error).message}` });
      }
    });
  });
}

/** Copy a finished build into SITE_DIR/builds/<time> and switch SITE_DIR/current to it in one step. */
function publish(dist: string) {
  const builds = join(SITE_DIR, 'builds');
  mkdirSync(builds, { recursive: true });
  const name = new Date().toISOString().replace(/[:.]/g, '-');
  cpSync(dist, join(builds, name), { recursive: true });
  const tmp = join(SITE_DIR, `.current-${process.pid}`);
  rmSync(tmp, { force: true });
  symlinkSync(join('builds', name), tmp);
  renameSync(tmp, join(SITE_DIR, 'current'));
  for (const old of readdirSync(builds).sort().slice(0, -2)) rmSync(join(builds, old), { recursive: true, force: true });
}

function rebuildSite(): Promise<{ ok: boolean; message: string }> {
  if (!building) {
    building = runBuild().then((r) => {
      Object.assign(lastBuild, { at: Date.now(), ok: r.ok });
      if (r.ok) console.log(r.message); else report(ctx, 'Building the website', r.message, { job: true });
      return r;
    }).finally(() => { building = null; });
  }
  return building;
}

/** The room on the disk the database is on, in bytes, and the size of the database with what is not merged into it yet. */
function disk() {
  try {
    const f = statfsSync(DATA_DIR), of = (file: string) => { try { return statSync(file).size; } catch { return 0; } };
    return { free: f.bavail * f.bsize, total: f.blocks * f.bsize, database: of(DB_FILE) + of(`${DB_FILE}-wal`) };
  } catch { return null; }
}

const ctx: AppContext = {
  db,
  cache: new MemoryCache(),
  env,
  defer: (p) => { p.catch((e) => report(ctx, 'Work after an answer', e)); },
  isDev: env.ENVIRONMENT === 'development',
  searches: new Map(),
  preconnect: net?.preconnect,
  rebuildSite: SITE_DIR ? rebuildSite : undefined,
  server: () => ({ started: STARTED, disk: disk(), site: SITE_DIR ? { ...lastBuild, building: !!building } : null }),
  backups: backupEngine({ file: DB_FILE, dataDir: DATA_DIR, encryptionKey: env.ENCRYPTION_KEY, site: vars.PUBLIC_SITE_URL!, guard: !!net, devBase: env.ENVIRONMENT === 'development' ? env.DEV_R2_BASE : undefined }),
};

if (!/^(off|0|false|no)$/i.test(vars.GEOIP || '')) startGeo(DATA_DIR, (lookup) => { ctx.geo = lookup; });

const app = createApp(() => ctx);

serve({
  port: PORT,
  hostname: vars.HOST || '0.0.0.0',
  fetch(req: Request) {
    // Only Caddy reaches this port; it sets X-Real-IP to the visitor's address. Anything the visitor
    // sent in these headers is dropped, so rate limits and click logs can't be spoofed.
    const real = req.headers.get('x-real-ip');
    for (const h of ['cf-connecting-ip', 'cf-ipcountry', 'x-forwarded-for']) req.headers.delete(h);
    if (real) req.headers.set('cf-connecting-ip', real);
    return app.fetch(req);
  },
}, () => {
  console.log(`GraceLink API on :${PORT} (${env.ENVIRONMENT}), database ${DB_FILE}`);
  setTimeout(() => warmPdf().catch((e) => report(ctx, 'Fonts for PDFs', e)), 5_000); // so the first download is as quick as the next ones
  if (!SITE_DIR) return;
  // First start: publish the build that ships in the image, so the site is up at once,
  // then rebuild with the live content.
  const baked = join(ROOT, 'apps', 'web', 'dist');
  if (!existsSync(join(SITE_DIR, 'current')) && existsSync(baked)) {
    try { publish(baked); console.log('published the site that ships with this version'); } catch (e) { report(ctx, 'Publishing the website', e); }
  }
  rebuildSite();
  if (REBUILD_HOURS > 0) setInterval(rebuildSite, REBUILD_HOURS * 3600_000);
});

const work = () => scheduled(ctx).catch((e) => report(ctx, 'The work every 15 minutes', e, { job: true }));
setTimeout(work, 60_000); // soon after a start, so that the dashboard knows how things are
setInterval(work, 15 * 60_000);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => { try { db.raw.close(); } catch { /* already closed */ } process.exit(0); });
}
