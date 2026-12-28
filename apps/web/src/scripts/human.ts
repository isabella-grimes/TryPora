/**
 * Bot protection of a form. When the team switched it on (Admin → Bot protection), the form carries an answer from
 * Cloudflare that a person is filling it in; the server checks it. While it is off, nothing is loaded from Cloudflare.
 */
import { turnstile, type Turnstile } from '../lib/turnstile';
import { api, locale } from './common';

export interface Guard {
  /** fetch() with the answer in it. An answer that was too old is replaced once by itself. */
  send(url: string, init: RequestInit): Promise<Response>;
  /** the answer is not there yet, so sending will take a moment */
  waiting(): boolean;
}

/** `before`: the box appears above this element, when Cloudflare wants a click. */
export function guard(form: HTMLElement, action: string, before: Element): Guard {
  const box = document.createElement('div');
  box.className = 'human';
  before.before(box);
  let check: Promise<Turnstile | null> | undefined, now: Turnstile | null | undefined, used = false;
  const start = (fresh = false) => (check ??= (async () => {
    const r = await fetch(api('/human'), fresh ? { cache: 'reload' } : {});
    const { forms: siteKey } = await r.json() as { forms: string | null };
    now = siteKey ? await turnstile(box, { siteKey, action, language: locale(), dark: document.documentElement.dataset.theme === 'dark' }) : null;
    return now;
  })().catch(() => { check = undefined; now = undefined; return null; }));
  const renew = () => { if (used) { used = false; now?.again(); } };
  form.addEventListener('focusin', () => { void start(); renew(); });

  const headers = async (): Promise<Record<string, string>> => {
    const c = await start();
    renew();
    const token = await c?.token().catch(() => '');
    if (!token) return {};
    used = true;
    return { 'cf-turnstile-response': token };
  };
  const once = async (url: string, init: RequestInit) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...(await headers()) } });
  return {
    waiting: () => now === undefined || (!!now && (used || !now.ready())),
    async send(url, init) {
      let r = await once(url, init);
      // switched on after this page asked, or the answer had run out. No answer at all (blocked by the browser): once is enough
      if (r.status === 403 && (now === null || used) && (await r.clone().json().catch(() => ({}))).code === 'human_check') {
        if (!now) { check = undefined; await start(true); }
        r = await once(url, init);
      }
      if (!r.ok) renew(); // the form stays open: the next answer is ready for the next try
      return r;
    },
  };
}
