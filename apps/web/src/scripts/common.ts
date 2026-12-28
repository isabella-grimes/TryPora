/** Shared client helpers: i18n, currency, formatting, API calls. Kept tiny for Core Web Vitals. */
declare global {
  interface Window { GL: { dict: Record<string, string>; locale: 'en' | 'ar'; apiBase: string } }
}

export const gl = () => window.GL;
export const locale = () => window.GL.locale;
export const api = (path: string) => window.GL.apiBase.replace(/\/$/, '') + path;

/** An airline's logo, from Aviasales' logo service. */
export const logoUrl = (code: string) => `https://pics.avs.io/240/80/${encodeURIComponent(code)}.webp`;

export function t(key: string, vars: Record<string, string | number> = {}): string {
  return (window.GL.dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

/** (Base.astro also writes this function into the page, so that the menu bar shows the right one from the start: it uses nothing from outside.) */
export function getCurrency(): string {
  try {
    const c = localStorage.getItem('gl_currency');
    if (c && ['GBP', 'USD', 'EUR', 'SAR'].includes(c)) return c;
  } catch { /* private mode */ }
  // GraceLink operates from the UK: pounds by default; Arabic visitors start in riyals, US English in dollars
  return document.documentElement.lang === 'ar' ? 'SAR' : /-US$/.test(navigator.language || '') ? 'USD' : 'GBP';
}
export function setCurrency(c: string) {
  try { localStorage.setItem('gl_currency', c); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('gl:currency', { detail: c }));
}

export function initCurrencySelect() {
  for (const sel of document.querySelectorAll<HTMLSelectElement>('[data-currency-select]')) {
    sel.value = getCurrency();
    sel.addEventListener('change', () => setCurrency(sel.value));
  }
  // keep query string when switching language on the results page
  const sw = document.querySelector<HTMLAnchorElement>('[data-lang-switch]');
  if (sw && location.search) sw.href = sw.getAttribute('href')!.split('?')[0] + location.search;
}

const fmtCache = new Map<string, Intl.NumberFormat>();
/** An amount with its currency in the page's language. Every price on the site is written here. */
export function moneyAs(amount: number, currency: string, options: Intl.NumberFormatOptions = {}): string {
  const ar = locale() === 'ar', key = `${ar}${currency}${JSON.stringify(options)}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { style: 'currency', currency, ...options });
    fmtCache.set(key, f);
  }
  // Arabic: "UK£" and the like keep their own order beside the amount
  return ar ? f.formatToParts(amount).map((p) => (p.type === 'currency' ? `\u2068${p.value}\u2069` : p.value)).join('') : f.format(amount);
}
export const money = (amount: number, currency: string) => moneyAs(Math.round(amount), currency, { maximumFractionDigits: 0 });

export function duration(mins?: number): string {
  if (mins == null || !isFinite(mins)) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  if (!h) return locale() === 'ar' ? `${m}د` : `${m}m`;
  return locale() === 'ar' ? `${h}س ${m}د` : `${h}h ${String(m).padStart(2, '0')}m`;
}

export function timeOf(iso?: string): string {
  const m = iso && /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : '';
}

export function dateLabel(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  const d = new Date(iso.slice(0, 10) + 'T12:00:00Z');
  if (isNaN(+d)) return ''; // no date in there
  return new Intl.DateTimeFormat(locale() === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { ...opts, timeZone: 'UTC' }).format(d);
}

/** "Adult, age 30": with the comma of the page's language. */
export const listed = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(locale() === 'ar' ? '، ' : ', ');

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export async function getJson<T>(path: string, init?: RequestInit, send: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<T> {
  const r = await send(api(path), { ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j as any).error || `HTTP ${r.status}`), { status: r.status, body: j });
  return j as T;
}

/**
 * Search whose results come in while partners are still answering: `onUpdate` gets what is there so far, the
 * returned promise the complete result. An error without `status` means that the connection was lost.
 * `part`: where two pages share one search, the first of them (takeoff.ts) or the one that gets the rest (results.ts).
 */
export async function searchStream<T>(query: unknown, onUpdate: (r: T) => void, signal?: AbortSignal, part?: 'first' | 'rest'): Promise<T> {
  const r = await fetch(api('/search') + (part ? `?part=${part}` : ''), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(query), signal });
  if (!r.ok || !r.body || !(r.headers.get('content-type') || '').includes('event-stream')) {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error((j as any).error || `HTTP ${r.status}`), { status: r.status, body: j });
    return j as T;
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error(t('results.error')); // cut off before the last update
    text += value;
    let end: number;
    while ((end = text.indexOf('\n\n')) >= 0) {
      const line = text.slice(0, end);
      text = text.slice(end + 2);
      if (!line.startsWith('data: ')) continue;
      const m = JSON.parse(line.slice(6)) as { done: boolean; result?: T; error?: string };
      if (m.error || !m.result) throw Object.assign(new Error(m.error || t('results.error')), { status: 500 });
      if (m.done) return m.result;
      onUpdate(m.result);
    }
  }
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => isoDate(new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000));
export const localeHref = (path: string) => (locale() === 'ar' ? '/ar' + path : path);

// Keep a random key for retries of the same form, without persisting traveller data.
export function checkoutHeaders() {
  let previous = '', key = '';
  return (body: string) => {
    if (body !== previous) {
      key = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
      previous = body;
    }
    return { 'content-type': 'application/json', 'idempotency-key': key };
  };
}

/** The WhatsApp mark on buttons that open a chat with the team. */
export const WA_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';
