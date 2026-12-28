/** What stands around every page: the menu, quick search, the light that says how things are, theme and account. */
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { can, req, type User } from './api';
import { Icon } from './icons';
import { MENU } from './menu';
import { page } from './page';
import { setTheme, theme, type Theme } from './theme';
import { animateLogoMarks, logoMark } from '../lib/logo-mark';

const Find = page(() => import('./Find').then((m) => m.default));

export interface Light { state: 'ok' | 'warn' | 'bad'; parts: { id: string; label: string; state: string }[]; errors: number; mode: 'live' | 'test'; todo: { id: string; n: number; label: string; level: string }[] }

/** Asked again every minute while the page is being looked at, and after moving to another page. */
function useLight(at: string): Light | null {
  const [light, setLight] = useState<Light | null>(null);
  const load = useCallback(() => { if (!document.hidden) req<Light>('GET', '/overview/light', undefined, { 'x-background': '1' }).then(setLight, () => { /* keeps the last one */ }); }, []);
  useEffect(load, [at]);
  useEffect(() => {
    const t = setInterval(load, 60_000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, []);
  return light;
}

/** Which menu item the things that wait belong to. */
const WHERE: Record<string, string> = { disputes: '/bookings', refunds: '/bookings', attention: '/bookings', stalled: '/bookings', requests: '/bookings', visa: '/visa', leads: '/own', tasks: '/crm', mail: '/email' };
const counts = (l: Light | null) => (l?.todo ?? []).reduce<Record<string, number>>((n, x) => { const p = WHERE[x.id]; if (p) n[p] = (n[p] ?? 0) + x.n; return n; }, l?.errors ? { '/logs': l.errors } : {});

const THEMES: [Theme, string, string][] = [['auto', 'Like the device', 'auto'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];

function Account({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [t, setT] = useState(theme());
  const box = useRef<HTMLDivElement>(null);
  const shut = () => (box.current as any)?.hidePopover?.();
  const name = user.name || user.email;
  return (
    <>
      <button type="button" class="avatar" popovertarget="account-box" aria-label={`Account of ${name}`}>{name.slice(0, 1).toUpperCase()}</button>
      <div ref={box} id="account-box" popover="auto" class="account-box">
        <div class="px-3 pt-2 pb-3"><div class="font-semibold break-words">{name}</div><div class="text-sm text-muted">{{ super_admin: 'Super admin', manager: 'Manager', viewer: 'Viewer' }[user.role]}</div></div>
        <div class="mx-3 mb-2 flex rounded-md bg-inset p-1" role="group" aria-label="Colours">
          {THEMES.map(([k, label, icon]) => <button type="button" aria-pressed={t === k} title={label} onClick={() => { setTheme(k); setT(k); }} class={'flex flex-1 items-center justify-center gap-1.5 rounded-sm py-1.5 text-sm ' + (t === k ? 'bg-card font-semibold shadow-sm' : 'text-muted')}><Icon name={icon} size={16} /> {k === 'auto' ? 'Auto' : label}</button>)}
        </div>
        <a href="#/account" class="account-item" onClick={shut}><Icon name="user" /> My account</a>
        <a href="/" target="_blank" rel="noopener" class="account-item" onClick={shut}><Icon name="external" /> View site</a>
        <button type="button" class="account-item" onClick={onSignOut}><Icon name="signout" /> Sign out</button>
      </div>
    </>
  );
}

function StatusLight({ light }: { light: Light | null }) {
  if (!light) return <span class="status-light" aria-hidden="true"><i class="lamp off"></i></span>;
  const n = light.parts.length, text = n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} a look` : light.errors ? `${light.errors} new ${light.errors === 1 ? 'error' : 'errors'}` : 'All working';
  return <a href="#/dashboard" class="status-light" aria-label={`System: ${text}`}><i class={`lamp ${n ? light.state : light.errors ? 'warn' : 'ok'}`}></i> <span>{text}</span></a>;
}

export function Shell({ user, current, at, onSignOut, children }: { user: User; current: string; /** the whole place, to notice moves */ at: string; onSignOut: () => void; children: ComponentChildren }) {
  const [menu, setMenu] = useState(false);
  const [find, setFind] = useState(false);
  const win = useRef<HTMLDivElement>(null), first = useRef(true);
  const light = useLight(at), n = counts(light);
  useEffect(() => animateLogoMarks(), []);
  // a new page starts at its top, and a screen reader starts reading there
  useEffect(() => {
    setMenu(false);
    if (first.current) { first.current = false; return; }
    win.current?.scrollTo(0, 0); window.scrollTo(0, 0);
    document.getElementById('page')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); setFind(true); } else if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);
  const badge = (path: string) => (n[path] ? <span class="count">{n[path] > 99 ? '99+' : n[path]}<span class="sr"> waiting</span></span> : null);
  const tab = (path: string, label: string, icon: string) => <a href={'#' + path} class={current === path ? 'on' : ''} aria-current={current === path ? 'page' : undefined}><span class="relative"><Icon name={icon} size={22} />{badge(path)}</span>{label}</a>;
  const logo = <><span dangerouslySetInnerHTML={{ __html: logoMark('gold') }} /><img src="/brand/wordmark-gold.webp" width="480" height="90" alt="GraceLink Travel & Tourism" /></>;
  return (
    <div class={'shell' + (menu ? ' menu-open' : '')}>
      <aside class="side" id="admin-nav">
        <a href="#/dashboard" class="logo">{logo}</a>
        <nav aria-label="Admin">
          {MENU.map((g) => {
            const items = g.items.filter((m) => !m.min || can(user, m.min));
            return items.length > 0 && (
              <div class="nav-group">
                {g.group && <div class="nav-h">{g.group}</div>}
                {items.map((m) => <a href={'#' + m.path} class={current === m.path ? 'on' : ''} aria-current={current === m.path ? 'page' : undefined}><Icon name={m.icon} /> <span class="grow">{m.label}</span>{badge(m.path)}</a>)}
              </div>
            );
          })}
        </nav>
      </aside>
      <div class="window" ref={win}>
        <header class="bar">
          <a href="#/dashboard" class="logo">{logo}</a>
          <button type="button" class="find-open" onClick={() => setFind(true)} aria-keyshortcuts="Control+K Meta+K"><Icon name="search" /> <span class="grow truncate text-start">Search pages, bookings and customers</span> <kbd>Ctrl K</kbd></button>
          <div class="ms-auto flex items-center gap-3"><StatusLight light={light} /><Account user={user} onSignOut={onSignOut} /></div>
        </header>
        <main id="page" class="page" tabIndex={-1}>{children}</main>
      </div>
      <nav class="tabbar" aria-label="Main pages">
        {tab('/dashboard', 'Dashboard', 'dashboard')}{tab('/bookings', 'Bookings', 'bookings')}{tab('/crm', 'CRM', 'crm')}
        <button type="button" onClick={() => { setMenu(false); setFind(true); }}><Icon name="search" size={22} />Search</button>
        <button type="button" aria-expanded={menu} aria-controls="admin-nav" onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} size={22} />Menu</button>
      </nav>
      {find && <Find user={user} onClose={() => setFind(false)} />}
    </div>
  );
}
