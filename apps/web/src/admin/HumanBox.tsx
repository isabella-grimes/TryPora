/** Cloudflare Turnstile in the admin panel (sign-in, and the test of the keys). Shows itself only when Cloudflare wants a click. */
import { useEffect, useRef } from 'preact/hooks';
import { turnstile, type Turnstile } from '../lib/turnstile';

export type HumanRef = { current: Promise<Turnstile> | null };

export function HumanBox({ siteKey, action, check }: { siteKey: string; action: 'login' | 'setup'; check: HumanRef }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = turnstile(box.current!, { siteKey, action, language: 'en' });
    p.catch(() => { /* whoever waits for the answer says so */ });
    check.current = p;
    return () => { if (check.current === p) check.current = null; p.then((x) => x.remove(), () => {}); };
  }, [siteKey]);
  return <div class="human" ref={box} />;
}

/** The answer for one try. */
export async function humanToken(check: HumanRef): Promise<string> {
  try { return await (await check.current!).token(); } catch {
    throw new Error('Cloudflare\'s security check did not load or finish. Switch off ad blockers for this page, reload it and try again.');
  }
}
