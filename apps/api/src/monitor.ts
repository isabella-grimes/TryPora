/**
 * Monitoring: what went wrong (app_errors) and whether every part worked, over time (health_checks).
 *
 * `report` stands wherever an error is caught: it writes a line in the server's own log and keeps the problem for
 * Admin → Dashboard. The same problem is one line with a counter, so a storm of errors cannot fill the database. An error
 * message can quote what it failed on, so personal details and keys are taken out before anything is saved.
 */
import { sha256Hex } from '@gracelink/core';
import type { AppContext } from './platform';
import { now } from './repo';

export type ErrorSource = 'server' | 'job' | 'website';
export type State = 'ok' | 'warn' | 'bad' | 'off';

/** Takes out what could be personal or secret: email addresses, keys, values in web addresses, long numbers and long codes. */
export function scrub(text: string): string {
  return text.slice(0, 5000)
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, '(email)')
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{6,}/gi, '$1 (key)')
    .replace(/([?&;][\w.-]{1,40}=)[^&;\s"'<>)]+/g, '$1…')
    .replace(/\b(?:sk|rk|pk|cs|pi|whsec|duffel|prod|sand|sandbox|cfut|cfat|cfk)_[\w-]{6,}/gi, '(key)')
    .replace(/(?<![\w/.-])(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{20,}(?![\w-])/g, '(code)')
    .replace(/\+?\d(?:[ ().-]?\d){7,}|\b[A-Z]{1,3}\d{6,}\b/g, '(number)'); // also passport numbers
}

/** The first lines of a stack trace, without the server's own folders. */
function whereInCode(e: unknown): string | null {
  const stack = e instanceof Error && e.stack ? e.stack.split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 6) : [];
  return stack.map((l) => l.trim().slice(3).replace(/(?:file:\/\/)?\/[^\s():]*?\/(?=(?:apps|packages|node_modules)\/)/g, '')).join('\n').slice(0, 1200) || null;
}

/** So that a storm of errors costs a few writes, not one for each: above this many in a minute they are only in the server's log. */
const A_MINUTE = 120;
let minute = 0, used = 0;
function room(): boolean {
  const m = Math.floor(Date.now() / 60_000);
  if (m !== minute) { minute = m; used = 0; }
  return ++used <= A_MINUTE;
}

/** Anybody can report an error of the website, so there is room for this many different open ones and no more. */
const MOST_OF_WEBSITE = 200;

export interface Problem { source: ErrorSource; place: string; message: string; detail?: string | null; booking?: string | null }

/** Saves a problem: a new line, or one more on the line it already has. A solved one that comes back is open again. */
export async function recordProblem(app: AppContext, p: Problem): Promise<void> {
  if (!room()) return;
  const place = scrub(p.place).replace(/\s+/g, ' ').trim().slice(0, 160) || '-', message = scrub(p.message).replace(/\s+/g, ' ').trim().slice(0, 400) || 'Unknown error';
  const detail = p.detail ? scrub(p.detail).slice(0, 1200) : null, t = now();
  if (p.source === 'website' && ((await app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM app_errors WHERE source='website' AND solved_at IS NULL"))?.n ?? 0) >= MOST_OF_WEBSITE) return;
  // numbers differ from time to time (ids, lengths, milliseconds) while the problem is the same
  const id = 'er' + (await sha256Hex(JSON.stringify([p.source, place, message.replace(/\d+/g, '#')]))).slice(0, 22);
  await app.db.batch([
    { sql: `INSERT INTO app_errors(id,source,place,message,detail,booking_id,first_at,last_at) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET count=count+1, last_at=excluded.last_at, message=excluded.message, detail=COALESCE(excluded.detail,detail), booking_id=COALESCE(excluded.booking_id,booking_id), solved_at=NULL, solved_by=NULL`,
      params: [id, p.source, place, message, detail, p.booking ?? null, t, t] },
    { sql: 'INSERT INTO app_error_hours(hour,source,n) VALUES(?,?,1) ON CONFLICT(hour,source) DO UPDATE SET n=n+1', params: [Math.floor(t / 3600_000), p.source] },
  ]);
}

/** An error was caught at `place`. Never throws, and nobody waits for it. */
export function report(app: AppContext, place: string, e: unknown, o: { job?: boolean; booking?: string } = {}): void {
  const message = e instanceof Error ? (e.message || e.name) : typeof e === 'string' ? e : 'Unknown error', detail = whereInCode(e);
  console.error(`${place}${o.booking ? ` (${o.booking})` : ''}: ${scrub(message)}${detail ? `\n${scrub(detail)}` : ''}`);
  app.defer(recordProblem(app, { source: o.job ? 'job' : 'server', place, message, detail, booking: o.booking }).catch(() => { /* it is in the server's log */ }));
}

/** One piece of the 15-minute work: what goes wrong in it is reported, and the rest still runs. */
export async function step(app: AppContext, name: string, work: () => Promise<unknown>): Promise<void> {
  try { await work(); } catch (e) { report(app, name, e, { job: true }); }
}

// ---------------- over time ----------------

const SLOT = 15 * 60_000, DAY = 86400_000;
const RANK: Record<State, number> = { off: 0, ok: 1, warn: 2, bad: 3 };
export const worst = (states: State[]): 'ok' | 'warn' | 'bad' => { const s = states.reduce<State>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok'); return s === 'off' ? 'ok' : s; };

export async function saveHealth(app: AppContext, parts: { id: string; state: State }[], ms: number): Promise<void> {
  const not = Object.fromEntries(parts.filter((p) => p.state === 'warn' || p.state === 'bad').map((p) => [p.id, p.state]));
  await app.db.run('INSERT INTO health_checks(at,state,parts,ms) VALUES(?,?,?,?) ON CONFLICT(at) DO NOTHING', now(), worst(parts.map((p) => p.state)), JSON.stringify(not), Math.round(ms));
}

export const lastHealth = (app: AppContext) => app.db.first<{ at: number; state: State; ms: number }>('SELECT at, state, ms FROM health_checks ORDER BY at DESC LIMIT 1');

export interface Lights {
  /** when the first of the lights begins */
  from: number;
  /** milliseconds */
  step: number;
  /** a letter for each quarter of an hour: o ok, w something slow, b something down, x the server was not running, - before monitoring began */
  states: string;
  /** share of the time the server was running, 0–1; null while that is not known yet */
  day: number | null; month: number | null; since: number | null;
}

/** The timer does not start on the quarter: a line this much before or after still counts for it. */
const NEAR = 6 * 60_000;
const LETTER = { ok: 'o', warn: 'w', bad: 'b' };

/** The last 24 hours, a quarter of an hour at a time, and how much of the last day and month the server was running. */
export async function healthLights(app: AppContext, t = now()): Promise<Lights> {
  const rows = await app.db.all<{ at: number; state: State }>('SELECT at, state FROM health_checks WHERE at>=? ORDER BY at', t - 30 * DAY);
  const from = Math.floor(t / SLOT) * SLOT - 95 * SLOT, since = rows[0]?.at ?? null;
  const today = rows.filter((r) => r.at >= from - NEAR);
  let states = '';
  for (let a = from; a <= t; a += SLOT) {
    const within = (m: number) => today.filter((r) => r.at >= a - m && r.at < a + SLOT + m);
    const here = within(0).length ? within(0) : within(NEAR).slice(0, 1);
    states += here.length ? LETTER[worst(here.map((r) => r.state))]
      : since === null || a + SLOT <= since ? '-'
      : t - a < SLOT + NEAR ? states.at(-1) ?? '-' // too early to say
      : 'x';
  }
  // more than 20 minutes from one line to the next: the server was not running in between
  const running = (span: number) => {
    if (since === null) return null;
    const start = Math.max(t - span, since);
    if (t - start < SLOT) return null;
    let off = 0, before = start;
    for (const at of [...rows.filter((r) => r.at > start).map((r) => r.at), t]) { if (at - before > 20 * 60_000) off += at - before - SLOT; before = at; }
    return 1 - off / (t - start);
  };
  return { from, step: SLOT, states, day: running(DAY), month: running(30 * DAY), since };
}

/** Old lines go with the other logs; solved problems nobody has seen since go after a week. */
export async function pruneMonitoring(app: AppContext, keepDays: number): Promise<void> {
  const t = now();
  await app.db.batch([
    { sql: 'DELETE FROM app_errors WHERE last_at<? OR (solved_at IS NOT NULL AND solved_at<?)', params: [t - keepDays * DAY, t - 7 * DAY] },
    { sql: 'DELETE FROM app_error_hours WHERE hour<?', params: [Math.floor((t - 90 * DAY) / 3600_000)] },
    { sql: 'DELETE FROM health_checks WHERE at<?', params: [t - 90 * DAY] },
  ]);
}
