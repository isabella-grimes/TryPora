/**
 * Cloudflare's Turnstile widget, shared by the site's forms (scripts/human.ts) and the admin panel. Its script loads only
 * when a form asks for it. The box needs the class `human`: it takes no room until it gets the class `on`.
 */
export interface Turnstile {
  /** the answer to send along; waits for it, and for the visitor when Cloudflare wants a click */
  token(): Promise<string>;
  /** there is an answer now */
  ready(): boolean;
  /** each answer works once: starts over */
  again(): void;
  remove(): void;
}
interface Api { render(box: HTMLElement, o: object): string; reset(id: string): void; remove(id: string): void }

/** how long an answer may take when nothing has to be clicked, and when something has */
const QUIET_MS = 20_000, CLICK_MS = 180_000;

let loading: Promise<Api> | undefined;
function load(): Promise<Api> {
  return (loading ??= new Promise<Api>((ok, no) => {
    const s = document.createElement('script');
    const failed = () => { loading = undefined; s.remove(); no(new Error('Turnstile did not load')); };
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => { const api = (window as unknown as { turnstile?: Api }).turnstile; if (api) ok(api); else failed(); };
    s.onerror = failed;
    document.head.append(s);
  }));
}

export async function turnstile(box: HTMLElement, o: { siteKey: string; action: string; language: string; dark?: boolean }): Promise<Turnstile> {
  const api = await load();
  let token = '', clicking = false, errors = 0;
  let waiting: { ok: (t: string) => void; no: (e: Error) => void; timer: number }[] = [];
  const fail = () => { const w = waiting; waiting = []; for (const x of w) { clearTimeout(x.timer); x.no(new Error('Turnstile gave no answer')); } };
  const room = box.parentElement?.clientWidth ?? 0; // the box itself takes no room yet
  const id = api.render(box, {
    sitekey: o.siteKey, action: o.action, language: o.language, theme: o.dark ? 'dark' : 'light',
    // most visitors never see it: the box appears only when Cloudflare wants a click
    appearance: 'interaction-only', size: room && room < 300 ? 'compact' : 'flexible', 'response-field': false,
    callback: (t: string) => { token = t; clicking = false; errors = 0; const w = waiting; waiting = []; for (const x of w) { clearTimeout(x.timer); x.ok(t); } },
    'expired-callback': () => { token = ''; },
    'before-interactive-callback': () => {
      clicking = true;
      box.classList.add('on');
      for (const x of waiting) { clearTimeout(x.timer); x.timer = window.setTimeout(fail, CLICK_MS); }
      if (waiting.length) box.scrollIntoView({ block: 'center' });
    },
    // it tries again by itself; after the third time there is no use in waiting
    'error-callback': () => { token = ''; if (++errors >= 3) fail(); return true; },
  });
  return {
    ready: () => !!token,
    token: () => (token ? Promise.resolve(token) : new Promise((ok, no) => {
      waiting.push({ ok, no, timer: window.setTimeout(fail, clicking ? CLICK_MS : QUIET_MS) });
      if (clicking) box.scrollIntoView({ block: 'center' });
    })),
    again: () => { token = ''; clicking = false; errors = 0; box.classList.remove('on'); api.reset(id); },
    remove: () => { fail(); api.remove(id); },
  };
}
