/**
 * Dashboard: does everything work, what sells, what waits for the team, what goes wrong. One answer of the server
 * (routes-monitor.ts) fills the whole page; it asks again every half minute while somebody looks at it.
 */
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { can, put, req, type TwoStep, type User } from './api';
import { actionName } from './actions';
import { DailyBars } from './DailyBars';
import { Icon } from './icons';
import { MENU } from './menu';
import { pickedMode, pickMode, type Mode } from './mode';
import { ModeSwitch, money, StatusBadge } from './sales-ui';
import { ago, Badge, ErrorBox } from './ui';

type State = 'ok' | 'warn' | 'bad' | 'off';
interface Part { id: string; label: string; state: State; text: string; href?: string; missing?: boolean }
type Pair = [n: number, minor: number];
interface CurrencySales { currency: string; today: Pair; yesterday: Pair; week: Pair; weekBefore: Pair; month: Pair; monthBefore: Pair; margin: number; refunded: number; days: number[]; counts: number[] }
interface AppError { id: string; source: 'server' | 'job' | 'website'; place: string; message: string; booking_id: string | null; count: number; first_at: number; last_at: number }
interface Overview {
  at: number; mode: 'live' | 'test'; modes: { live: number; test: number };
  system: { state: State; parts: Part[] };
  lights: { from: number; step: number; states: string; day: number | null; month: number | null; since: number | null };
  sales: CurrencySales[];
  todo: { id: string; label: string; n: number; href: string; level: 'bad' | 'warn' | 'info' }[];
  traffic: { visitors: [number, number]; searches: [number, number]; noResults: number; searchMs: number | null; hours: number[]; firstHour: number; week: { visitors: number; searches: number; started: number; confirmed: number } };
  errors: { open: number; today: number; website: number; latest: AppError[]; hours: number[] };
  suppliers: { id: string; name: string; category: string; href: string; state: State; message: string | null; checked: number | null; calls: number; errors: number; ms: number | null; slow: number }[];
  bookings: { id: string; ref: string; status: string; category: string; summary: string; lead_name: string; currency: string; sell_minor: number; created_at: number }[];
  activity: { id: number; user_email: string | null; action: string; target_type: string | null; target_id: string | null; created_at: number }[];
}

const num = (n: number) => n.toLocaleString('en-GB');
const many = (n: number, one: string, more = one + 's') => `${num(n)} ${n === 1 ? one : more}`;
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const seconds = (ms: number | null) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
/** 99.98 must not be shown as 100 */
const share = (x: number) => `${x === 1 ? 100 : Math.floor(x * 1000) / 10}%`;
const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Some pages are for some roles only: no link that ends in "not allowed". */
const allowed = (user: User, href?: string) => { const m = MENU.flatMap((g) => g.items).find((x) => href?.startsWith(x.path)); return !!href && (!m?.min || can(user, m.min)); };

function Box({ title, more, class: c = '', children }: { title: string; more?: ComponentChildren; class?: string; children: ComponentChildren }) {
  return (
    <section class={'min-w-0 overflow-hidden rounded-lg border bg-card ' + c}>
      <div class="flex items-baseline justify-between gap-4 px-5 pt-4 pb-3"><h2 class="m-0">{title}</h2>{more && <div class="text-sm">{more}</div>}</div>
      {children}
    </section>
  );
}

// ---------------- does everything work ----------------

const LAMP: Record<string, [css: string, words: string]> = { o: ['bg-lamp-ok', 'Working'], w: ['bg-lamp-warn', 'Working, with a problem'], b: ['bg-lamp-bad', 'Something did not work'], x: ['bg-lamp-off', 'The server was not running'], '-': ['bg-lamp-off opacity-45', 'Before the first check'] };

/** The last 24 hours as the lights beside a runway: one for each quarter of an hour. */
function Lights({ l }: { l: Overview['lights'] }) {
  const [at, setAt] = useState<number | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const move = (e: PointerEvent) => { const r = row.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(l.states.length - 1, Math.floor(((e.clientX - r.left) / r.width) * l.states.length)))); };
  const part = (i: number) => `${clock(l.from + i * l.step)} to ${clock(l.from + (i + 1) * l.step)}`;
  // the same in words: every stretch of time that was not good
  const gaps: string[] = [];
  for (let i = 0; i < l.states.length;) {
    const s = l.states[i]; let j = i; while (l.states[j] === s) j++;
    if (s === 'x' || s === 'b' || s === 'w') gaps.push(`${clock(l.from + i * l.step)} to ${clock(l.from + j * l.step)}: ${LAMP[s][1].toLowerCase()}`);
    i = j;
  }
  const pos = at == null ? 0 : ((at + 0.5) / l.states.length) * 100;
  return (
    <div>
      <div ref={row} role="img" aria-label={gaps.length ? `The last 24 hours. ${gaps.join('. ')}` : 'The last 24 hours: working the whole time'} class="relative flex h-9 items-stretch gap-px sm:gap-[3px]" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {[...l.states].map((s, i) => <i class={`min-w-0 flex-1 rounded-[1px] transition-transform sm:rounded-[2px] ${LAMP[s][0]} ${at === i ? 'scale-y-125' : ''}`}></i>)}
        {at != null && <div class="tip" style={{ left: `${pos}%`, transform: `translate(${pos > 80 ? -100 : pos < 20 ? 0 : -50}%, -100%)` }}><strong>{part(at)}</strong><br />{LAMP[l.states[at]][1]}</div>}
      </div>
      <div class="mt-2 flex flex-wrap justify-between gap-x-6 text-sm text-frame-mute">
        <span>{clock(l.from)} yesterday</span>
        {gaps.length > 0 && <span class="text-frame-ink max-lg:order-last max-lg:w-full">{gaps.slice(-2).join('. ')}{gaps.length > 2 ? `. ${gaps.length - 2} more before` : ''}</span>}
        <span>Now</span>
      </div>
    </div>
  );
}

function PartRow({ p, user }: { p: Part; user: User }) {
  return (
    <li class="flex min-w-0 gap-3">
      <i class={`lamp mt-[.45rem] ${p.state}`}></i>
      <div class="min-w-0"><strong class="text-[#fff]">{p.label}</strong> <span class="sr">{{ ok: 'works', warn: 'needs a look', bad: 'does not work', off: 'is off' }[p.state]}:</span> <span class="break-words text-frame-ink">{p.text}</span> {allowed(user, p.href) && (p.state === 'bad' || p.state === 'warn' || p.missing) && <a class="whitespace-nowrap font-semibold text-[#ecc98a]" href={'#' + p.href}>{p.missing ? 'Set it up' : 'Open'}</a>}</div>
    </li>
  );
}

function Board({ d, user }: { d: Overview; user: User }) {
  const { parts, state } = d.system;
  const wrong = parts.filter((p) => p.state === 'bad' || p.state === 'warn'), missing = parts.filter((p) => p.missing), rest = parts.filter((p) => !wrong.includes(p) && !missing.includes(p));
  wrong.sort((a, b) => (a.state === b.state ? 0 : a.state === 'bad' ? -1 : 1));
  const down = wrong.filter((p) => p.state === 'bad');
  const says = state === 'ok' ? 'Everything is working' : down.length ? `${list(down.slice(0, 2).map((p) => p.label))}${down.length > 2 ? ` and ${down.length - 2} more` : ''} ${down.length > 1 ? 'do' : 'does'} not work` : `Working, but ${list(wrong.slice(0, 2).map((p) => p.label))}${wrong.length > 2 ? ` and ${wrong.length - 2} more` : ''} ${wrong.length > 1 ? 'need' : 'needs'} a look`;
  const { month, since, day } = d.lights;
  return (
    <section aria-label="System" class="mb-4 rounded-xl bg-frame px-5 pt-5 pb-4 text-[#fff] sm:px-7 sm:pt-6 dark:border dark:border-frame-line">
      <div class="flex flex-wrap items-start justify-between gap-x-10 gap-y-3">
        <div class="flex min-w-0 items-start gap-4">
          <i class={`lamp mt-2.5 size-4! ${state}`}></i>
          <div class="min-w-0">
            <p class="m-0 text-2xl font-semibold tracking-tight">{says}</p>
            <p class="mt-1 mb-0 text-frame-ink">{many(parts.length - missing.length, 'part')} checked {ago(d.at)}{missing.length > 0 && `, ${missing.length} not set up yet`}</p>
          </div>
        </div>
        {month != null && since != null && (
          <dl class="m-0 flex gap-8">
            <div><dt class="text-sm text-frame-mute">Last 24 hours</dt><dd class="m-0 text-xl font-semibold">{day == null ? '—' : share(day)}</dd></div>
            <div><dt class="text-sm text-frame-mute">{Date.now() - since > 29 * 86_400_000 ? 'Last 30 days' : `Since ${new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}</dt><dd class="m-0 text-xl font-semibold">{share(month)}</dd></div>
          </dl>
        )}
      </div>
      {wrong.length > 0 && <ul class="mt-4 mb-0 grid list-none gap-2.5 p-0">{wrong.map((p) => <PartRow p={p} user={user} />)}</ul>}
      <div class="mt-5"><Lights l={d.lights} /></div>
      <details class="group mt-4 border-t border-frame-line pt-3">
        <summary class="flex cursor-pointer list-none flex-wrap items-center gap-x-5 gap-y-1.5 text-frame-ink [&::-webkit-details-marker]:hidden">
          {parts.map((p) => <span class="inline-flex items-center gap-2"><i class={`lamp ${p.state}`}></i>{p.label}</span>)}
          <span class="ms-auto inline-flex items-center gap-1.5 font-semibold text-[#ecc98a]">Details <span class="transition-transform group-open:rotate-90"><Icon name="chevron" size={14} /></span></span>
        </summary>
        <ul class="mt-4 mb-1 grid list-none gap-x-10 gap-y-2.5 p-0 lg:grid-cols-2">{[...wrong, ...missing, ...rest].map((p) => <PartRow p={p} user={user} />)}</ul>
      </details>
    </section>
  );
}

// ---------------- what sells ----------------

function Sold({ label, now, before, than, none, currency }: { label: string; now: Pair; before: Pair; than: string; none: string; currency: string }) {
  const change = before[1] ? Math.round(((now[1] - before[1]) / before[1]) * 100) : null;
  return (
    <div class="min-w-0">
      <div class="text-sm text-muted">{label}</div>
      <div class="text-2xl font-semibold tracking-tight break-words">{money(now[1], currency)}</div>
      <div class="text-sm text-muted">{many(now[0], 'booking')}</div>
      <div class="text-sm">{change == null ? <span class="text-muted">{none}</span> : change === 0 ? <span class="text-muted">The same as {than}</span> : <span class={change > 0 ? 'text-ok' : 'text-bad'}>{change > 0 ? '▲' : '▼'} {num(Math.abs(change))}% <span class="text-muted">on {than}</span></span>}</div>
    </div>
  );
}

function Sales({ d }: { d: Overview }) {
  const [picked, setPicked] = useState('');
  const s = d.sales.find((x) => x.currency === picked) ?? d.sales[0];
  const day = (i: number) => new Date(Math.floor(d.at / 86_400_000 - 29 + i) * 86_400_000).toISOString().slice(0, 10);
  return (
    <Box title="Sales" class="order-2" more={<a href="#/sales">Sales overview</a>}>
      {!s ? <p class="m-0 px-5 pb-6 text-muted">{d.mode === 'test' ? 'No test booking was confirmed in the last 60 days.' : 'No booking was confirmed in the last 60 days.'} Sales show here as soon as a booking is confirmed.</p> : (
        <div class="px-5 pb-5">
          {d.sales.length > 1 && <div class="seg-tabs" role="group" aria-label="Currency">{d.sales.map((x) => <button type="button" class={x === s ? 'on' : ''} aria-pressed={x === s} onClick={() => setPicked(x.currency)}>{x.currency}</button>)}</div>}
          <div class="grid grid-cols-1 gap-x-6 gap-y-4 pb-5 sm:grid-cols-3">
            <Sold label="Today" now={s.today} before={s.yesterday} than="yesterday by this time" none="None yesterday by this time" currency={s.currency} />
            <Sold label="Last 7 days" now={s.week} before={s.weekBefore} than="the 7 days before" none="None in the 7 days before" currency={s.currency} />
            <Sold label="Last 30 days" now={s.month} before={s.monthBefore} than="the 30 days before" none="None in the 30 days before" currency={s.currency} />
          </div>
          <DailyBars bare label={`Sales per day, ${s.currency}`} format={(v) => money(v, s.currency).replace(/\.00$/, '')} rows={s.days.map((value, i) => ({ day: day(i), value }))} />
          <p class="mt-3 mb-0 text-sm text-muted">Margin of the 30 days: <strong class="text-ink">{money(s.margin, s.currency)}</strong>. Given back to customers: <strong class="text-ink">{money(s.refunded, s.currency)}</strong>. Days are in UTC.</p>
        </div>
      )}
    </Box>
  );
}

// ---------------- what waits, what goes wrong ----------------

function Waiting({ d, user, twoStep }: { d: Overview; user: User; twoStep: TwoStep }) {
  const items = d.todo.filter((t) => allowed(user, t.href));
  return (
    <Box title="Waiting for you" class="order-1">
      {!items.length && <p class="m-0 px-5 pb-5 text-muted">Nothing is waiting. New bookings and requests show here.</p>}
      <ul class="m-0 list-none p-0 pb-2">
        {items.map((t) => (
          <li><a href={'#' + t.href} class="flex items-center gap-3 px-5 py-2.5 text-ink no-underline hover:bg-inset">
            <span class={`grid h-7 min-w-7 shrink-0 place-items-center rounded-full px-1.5 text-sm font-bold ${{ bad: 'bg-bad-bg text-bad', warn: 'bg-warn-bg text-warn', info: 'bg-info-bg text-info' }[t.level]}`}>{num(t.n)}</span>
            <span class="min-w-0 flex-1 font-medium">{t.label}</span><span class="text-muted"><Icon name="chevron" size={16} /></span>
          </a></li>
        ))}
        {!twoStep.on && <li><a href="#/account" class="flex items-center gap-3 px-5 py-2.5 text-ink no-underline hover:bg-inset">
          <span class="grid size-7 shrink-0 place-items-center rounded-full bg-warn-bg text-warn"><Icon name="protection" size={16} /></span>
          <span class="min-w-0 flex-1"><span class="font-medium">Protect your login with an app on your phone</span><span class="block text-sm text-muted">Now your password alone opens this admin.</span></span><span class="text-muted"><Icon name="chevron" size={16} /></span>
        </a></li>}
      </ul>
    </Box>
  );
}

const hourName = (h: string) => clock(Number(h));
const hours = (first: number, values: number[]) => values.map((value, i) => ({ day: String(first + i * 3600_000), value }));

function Errors({ d, user, solved }: { d: Overview; user: User; solved: (id: string) => void }) {
  const e = d.errors;
  return (
    <Box title="Errors" class="order-3" more={<a href="#/logs/errors">All errors</a>}>
      <div class="px-5 pb-4">
        <p class="m-0">{e.open === 0 && e.website === 0 ? 'No open errors.' : <><strong>{num(e.today)}</strong> on the server in the last 24 hours, <strong>{num(e.open)}</strong> open{e.website > 0 && <>, <strong>{num(e.website)}</strong> in visitors' browsers</>}.</>}</p>
        {e.hours.some(Boolean) && <div class="mt-3"><DailyBars bare label="Errors per hour" name={hourName} format={num} rows={hours(d.traffic.firstHour, e.hours)} /></div>}
      </div>
      {e.latest.length > 0 && (
        <ul class="m-0 list-none p-0 pb-2">
          {e.latest.map((x) => (
            <li class="flex items-start gap-3 border-t px-5 py-2.5">
              <div class="min-w-0 flex-1"><div class="font-medium break-words">{x.message}</div><div class="text-sm break-words text-muted">{x.place}, {x.count > 1 ? `${num(x.count)} times, last ` : ''}{ago(x.last_at)}{x.booking_id && <>. <a href={`#/bookings/${x.booking_id}`}>Open the booking</a></>}</div></div>
              {can(user, 'manager') && <button type="button" class="b sm" onClick={() => solved(x.id)}>Solved</button>}
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Suppliers({ d }: { d: Overview }) {
  return (
    <Box title="Suppliers and partners" more={<a href="#/logs">Every request</a>} class="order-6 overflow-x-auto!">
      {!d.suppliers.length ? <p class="m-0 px-5 pb-5 text-muted">Nothing is switched on. <a href="#/suppliers">Connect a supplier</a> to show flights, hotels and tours.</p> : (
        <table class="t">
          <thead><tr><th>Connection</th><th class="n">Requests</th><th class="n">Failed</th><th class="n">Answers in</th></tr></thead>
          <tbody>{d.suppliers.map((s) => (
            <tr>
              <td><a href={'#' + s.href} class="inline-flex items-center gap-2.5 font-semibold text-ink no-underline hover:underline"><i class={`lamp ${s.state}`}></i>{s.name}<span class="sr">{{ ok: ', works', warn: ', slow or failing at times', bad: ', does not answer', off: ', not checked yet' }[s.state]}</span></a>{s.message && s.state !== 'ok' && <div class="text-sm break-words text-muted">{s.message}</div>}</td>
              <td class="n">{num(s.calls)}</td>
              <td class="n">{s.errors ? <span class="font-semibold text-bad">{num(s.errors)}</span> : '0'}</td>
              <td class="n">{seconds(s.ms)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p class="m-0 border-t px-5 py-3 text-sm text-muted">The last 24 hours.</p>
    </Box>
  );
}

// ---------------- visitors ----------------

function Visitors({ d }: { d: Overview }) {
  const t = d.traffic, w = t.week, most = Math.max(1, w.visitors, w.searches, w.started, w.confirmed);
  return (
    <Box title="Visitors and searches" class="order-5" more={<a href="#/analytics">Analytics</a>}>
      <div class="grid gap-x-10 gap-y-6 px-5 pb-5 lg:grid-cols-2">
        <div class="min-w-0">
          <div class="grid grid-cols-2 gap-4 pb-4">
            <div><div class="text-sm text-muted">Visitors today</div><div class="text-2xl font-semibold tracking-tight">{num(t.visitors[0])}</div><div class="text-sm text-muted">{num(t.visitors[1])} yesterday by this time</div></div>
            <div><div class="text-sm text-muted">Searches today</div><div class="text-2xl font-semibold tracking-tight">{num(t.searches[0])}</div><div class="text-sm text-muted">{num(t.searches[1])} yesterday by this time</div></div>
          </div>
          <DailyBars bare label="Searches per hour" name={hourName} format={num} rows={hours(t.firstHour, t.hours)} />
        </div>
        <div class="min-w-0">
          <h3 class="mt-0">From visitor to booking, last 7 days</h3>
          <dl class="m-0 grid gap-3">
            {([['Visitors', w.visitors], ['Searches', w.searches], ['Bookings started', w.started], ['Bookings confirmed', w.confirmed]] as const).map(([label, n]) => (
              <div class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1"><dt>{label}</dt><dd class="m-0 font-semibold">{num(n)}</dd><dd class="col-span-2 m-0 h-2 rounded-full bg-inset" aria-hidden="true"><div class="h-2 rounded-full bg-(--bar)" style={{ width: n ? `max(.5rem, ${(n / most) * 100}%)` : 0 }}></div></dd></div>
            ))}
          </dl>
          <p class="mt-4 mb-0 text-sm text-muted">{t.noResults ? <><strong class="text-ink">{many(t.noResults, 'search', 'searches')}</strong> today found nothing.</> : 'Every search today found something.'}{t.searchMs != null && <> A search takes <strong class="text-ink">{seconds(t.searchMs)}</strong> on average.</>}</p>
        </div>
      </div>
    </Box>
  );
}

function Latest({ d }: { d: Overview }) {
  return (
    <Box title="Latest bookings" class="order-4" more={<a href={`#/bookings${d.mode === 'test' ? '?mode=test' : ''}`}>All bookings</a>}>
      {!d.bookings.length ? <p class="m-0 px-5 pb-5 text-muted">No bookings yet.</p> : (
        <ul class="m-0 list-none p-0 pb-2">
          {d.bookings.map((b) => (
            <li><a href={`#/bookings/${b.id}`} class="flex items-start gap-3 px-5 py-2.5 text-ink no-underline hover:bg-inset">
              <span class="mt-0.5 text-muted"><Icon name={b.category in { flights: 1, hotels: 1, tours: 1 } ? b.category : 'bookings'} /></span>
              <span class="min-w-0 flex-1"><span class="line-clamp-2 font-medium">{b.summary}</span><span class="block truncate text-sm text-muted">{b.lead_name}, {ago(b.created_at)}</span></span>
              <span class="shrink-0 text-end"><span class="block font-semibold">{money(b.sell_minor, b.currency)}</span><StatusBadge s={b.status} /></span>
            </a></li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Activity({ d }: { d: Overview }) {
  return (
    <Box title="Latest changes" class="order-7" more={<a href="#/users">Users and audit</a>}>
      <ul class="m-0 list-none p-0 pb-3">
        {d.activity.map((x) => <li class="flex items-baseline justify-between gap-4 px-5 py-2"><span class="min-w-0"><span class="font-medium">{actionName(x.action)}</span><span class="block truncate text-sm text-muted">{x.user_email ?? 'GraceLink'}</span></span><span class="shrink-0 text-sm text-muted">{ago(x.created_at)}</span></li>)}
      </ul>
    </Box>
  );
}

// ---------------- the page ----------------

const EVERY = 30_000;
let kept: Overview | null = null;

export default function Dashboard({ user, twoStep }: { user: User; twoStep: TwoStep }) {
  const [d, setD] = useState<Overview | null>(kept);
  const [mode, setMode] = useState(pickedMode());
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const load = useCallback((by: 'person' | 'itself' | 'start') => {
    if (by === 'itself' && document.hidden) return;
    const mine = ++turn.current, chosen = pickedMode();
    if (by === 'person') setBusy(true);
    const q = [chosen && `mode=${chosen}`, by === 'person' && 'fresh=1'].filter(Boolean).join('&');
    req<Overview>('GET', '/overview' + (q && '?' + q), undefined, by === 'itself' ? { 'x-background': '1' } : undefined)
      .then((r) => { if (mine === turn.current) { kept = r; setD(r); setError(null); } }, (e) => { if (mine === turn.current) setError(e); })
      .finally(() => { if (mine === turn.current) setBusy(false); });
  }, []);
  useEffect(() => { load('start'); }, [mode]);
  useEffect(() => {
    const again = () => load('itself'), t = setInterval(again, EVERY);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); turn.current++; };
  }, []);
  const pick = (m: Mode) => { pickMode(m); setMode(m); };
  const solved = (id: string) => { put(`/errors/${id}`, { solved: true }).then(() => load('person'), setError); };
  const shown = mode || d?.mode;
  return (
    <div>
      <header class="ph">
        <div><h1>Dashboard</h1></div>
        <div class="flex flex-wrap items-center gap-3">
          {d && d.modes.test > 0 && <ModeSwitch mode={shown} set={pick} n={d.modes} />}
          <button type="button" class="b" disabled={busy} onClick={() => load('person')}><Icon name="refresh" size={16} /> {busy ? 'Checking…' : 'Check now'}</button>
        </div>
      </header>
      {!!error && <div class="mb-4"><ErrorBox error={error} />{d && <p class="mt-2 mb-0 text-sm text-muted">What you see is from {clock(d.at)}.</p>}</div>}
      {!d ? !error && <div class="grid gap-4" role="status" aria-label="Loading"><div class="h-56 rounded-xl bg-frame opacity-90"></div><div class="grid gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]"><div class="h-72 rounded-lg bg-card"></div><div class="h-72 rounded-lg bg-card"></div></div></div> : (
        <>
          <Board d={d} user={user} />
          {d.mode === 'test' && <p class="mt-0 mb-4 text-sm"><Badge tone="warn">Test</Badge> <span class="text-muted">Sales and bookings below were made with test keys: no real money.{d.modes.live === 0 && ' Real ones show here by themselves as soon as there is one.'}</span></p>}
          {/* two columns; on a phone one, with what waits first */}
          <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
            <div class="contents lg:grid lg:grid-cols-1 lg:gap-4"><Sales d={d} /><Latest d={d} /><Visitors d={d} /><Suppliers d={d} /></div>
            <div class="contents lg:grid lg:grid-cols-1 lg:gap-4">
              <Waiting d={d} user={user} twoStep={twoStep} /><Errors d={d} user={user} solved={solved} />
              {d.activity.length > 0 && <Activity d={d} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
