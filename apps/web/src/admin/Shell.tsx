/** What stands around every page: the menu, quick search, the light that says how things are, theme and account. */
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { can, req, type User } from './api';
import { Glyph as Icon } from './Glyph';
import { MENU, type MenuItem } from './menu';
import { page } from './page';
import { setTheme, theme, type Theme } from './theme';

const preview=import.meta.env.PUBLIC_TRYPORA_PREVIEW==='1';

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


const roleNames={super_admin:'Super admin', manager:'Manager', viewer:'Viewer'};
const initial = (name:string) => name.split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase();
function Account({user,onSignOut}:{user:User;onSignOut:()=>void}){
  const [t,setT]=useState(theme());
  const box=useRef<HTMLDivElement>(null);
  const name=user.name||user.email;
  const close=()=>box.current?.hidePopover();
  const choose=(v:Theme)=>{setTheme(v);setT(v)};
  return <>
    <button class="tool switch-light" type="button" aria-label="Toggle light and dark theme" title="Toggle theme"
      onClick={()=>choose(document.documentElement.dataset.theme==='dark'?'light':'dark')}>
      <span class="show-light"><Icon name="moon" size={20}/></span><span class="show-dark"><Icon name="sun" size={20}/></span>
    </button>
    <button class="profile" popovertarget="account-box" aria-label={'Account of '+name}>
      <span class="avatar">{initial(name)}</span>
      <span class="staff"><strong>{name}</strong><small>{roleNames[user.role]}</small></span>
      <Icon name="down" size={16}/>
    </button>
    <div ref={box} id="account-box" popover="auto" class="account-box">
      <div class="identity"><strong>{name}</strong><span>{roleNames[user.role]}</span></div>
      <div class="theme-choice" role="group" aria-label="Appearance">
        {THEMES.map(([k,label,icon])=><button key={k} type="button" aria-pressed={t===k} title={label} onClick={()=>choose(k)}><Icon name={icon} size={16}/>{k==='auto'?'Auto':label}</button>)}
      </div>
      <a href="#/account" class="account-item" onClick={close}><Icon name="user"/>My account</a>
      <a href="/" target="_blank" rel="noopener" class="account-item" onClick={close}><Icon name="site"/>View website</a>
      {preview?<a class="account-item" href="/"><Icon name="external"/>Exit preview</a>:
        <button type="button" class="account-item" onClick={onSignOut}><Icon name="logout"/>Sign out</button>}
    </div>
  </>
}

function Inbox({light}:{light:Light|null}){
  const ref=useRef<HTMLDivElement>(null);
  const close=()=>ref.current?.hidePopover();
  const todo=light?.todo||[];
  const issues=(light?.errors||0)+(light?.parts.length||0)+todo.reduce((n,v)=>n+v.n,0);
  return <>
    <button type="button" popovertarget="admin-inbox" class="tool alert-open" title="Notifications" aria-label={'Notifications, '+issues+' pending'}>
      <Icon name="bell" size={21}/>{!!issues&&<i/>}
    </button>
    <div ref={ref} id="admin-inbox" popover="auto" class="account-box inbox">
      <h2>Notifications</h2>
      {!light?<p>Checking for updates…</p>:!issues?<p>No pending actions.</p>:<>
        {todo.map(x=><a key={x.id} class="account-item" href={'#'+(WHERE[x.id]||'/dashboard')+(x.id==='requests'?'?status=requested&mode='+light.mode:'')} onClick={close}>
          <Icon name={x.id==='requests'?'bookings':'tasks'}/><span class="grow">{x.label}</span><span class="count">{x.n}</span></a>)}
        {!!light.parts.length&&<a href="#/dashboard?panel=status" class="account-item" onClick={close}><Icon name="logs"/>Check system health</a>}
        {!!light.errors&&<a href="#/logs/errors" class="account-item" onClick={close}><Icon name="info"/>{light.errors} open errors</a>}
      </>}
    </div>
  </>
}

const navItems=MENU.flatMap(g=>g.items);
const groups=[
  {label:'Workspace',links:['/dashboard','/bookings','/crm','/analytics']},
  {label:'Finance',links:['/sales','/invoices','/accounting','/selling']},
];
const folders=[
  {label:'Connections',icon:'integrations',links:['/payments','/suppliers','/partners','/email']},
  {label:'Website',icon:'site',links:['/own','/visa','/content']},
  {label:'System',icon:'admin',links:['/logs','/protection','/backups','/users']},
];
const labels:Record<string,string>={'/crm':'Customers','/analytics':'Analytics','/selling':'Pricing & sales','/suppliers':'Suppliers'};
const itemFor=(path:string)=>navItems.find(m=>m.path===path)!;
export function Shell({ user, current, at, onSignOut, children }: { user: User; current: string; /** the whole place, to notice moves */ at: string; onSignOut: () => void; children: ComponentChildren }) {
  const [menu, setMenu] = useState(false);
  const [find, setFind] = useState(false);
  const win = useRef<HTMLDivElement>(null), first = useRef(true);
  const light = useLight(at), n = counts(light);
  // a new page starts at its top, and a screen reader starts reading there
  useEffect(() => {
    setMenu(false);
    if (first.current) { first.current = false; return; }
    if (at !== '/dashboard?panel=status') {
      win.current?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    }
    document.getElementById('page')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); setFind(true); } else if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  const [compact,setCompact]=useState(()=>{try{return localStorage.getItem('tp.sidebar')==='small'}catch{return false}});
  const [folder,setFolder]=useState('');
  const selected=folders.find(f=>f.links.includes(current))?.label;
  useEffect(()=>{setFolder(selected||'')},[at,selected]);
  useEffect(()=>{
    const section=itemFor(current);
    document.title=(section?.label || (current==='/account'?'My account':'Dashboard'))+' · TryPora Admin';
  },[current]);
  const shrink=(value:boolean)=>{setCompact(value);try{localStorage.setItem('tp.sidebar',value?'small':'normal')}catch{}};
  const badge=(path:string)=>n[path]?<span class="count">{n[path]>99?'99+':n[path]}<span class="sr"> waiting</span></span>:null;
  const visible=(p:string)=>{const m=itemFor(p);return m&&(!m.min||can(user,m.min))};
  const navLink=({path,label,icon}:MenuItem)=>{
    const title=labels[path]||label;
    return <a key={path} href={'#'+path} aria-label={title} title={title} class={current===path?'on':''}
      aria-current={current===path?'page':undefined} onClick={()=>setMenu(false)}>
      <Icon name={icon}/><span class="nav-label">{title}</span>{badge(path)}</a>;
  };
  const tab=(path:string,label:string,icon:string)=><a href={'#'+path} class={current===path?'on':''}
    aria-current={current===path?'page':undefined} onClick={()=>setMenu(false)}><span class="relative"><Icon name={icon} size={21}/>{badge(path)}</span>{label}</a>;
  const brand=<a href="#/dashboard" class="brand-admin" aria-label="TryPora dashboard" onClick={()=>setMenu(false)}>
    <img class="brand-admin-symbol" src="/brand/trypora-mark.webp" alt="" width="42" height="34"/>
    <span>TryPora</span>
  </a>;
  const health=light?.parts.length?light.state:light?.errors?'warn':light?'ok':'off';
  useEffect(()=>{
    const mobile=window.matchMedia('(max-width: 1023px)');
    const close=()=>{ if(!mobile.matches) setMenu(false); };
    mobile.addEventListener('change',close);
    return ()=>mobile.removeEventListener('change',close);
  },[]);
  const hidden=menu&&window.matchMedia('(max-width: 1023px)').matches;
  return (
    <div class={'shell'+(menu?' menu-open':'')+(compact?' compact-nav':'')}>
      <aside class="side" id="admin-nav">
        <div class="side-top">{brand}<button type="button" class="tool close-side" onClick={()=>setMenu(false)} aria-label="Close navigation"><Icon name="close"/></button></div>
        <nav aria-label="Admin">
          {groups.map(g=><div class="nav-group" key={g.label}><div class="nav-h">{g.label}</div>
            {g.links.filter(visible).map(p=>navLink(itemFor(p)))}</div>)}
          <div class="nav-group"><div class="nav-h">Management</div>
            {folders.map(f=>{
              const links=f.links.filter(visible);
              if(!links.length)return null;
              const open=folder===f.label;
              return <div key={f.label} class="nav-folder">
                <button type="button" class={selected===f.label?'sub-active':''} aria-expanded={open&&(!compact||menu)} aria-controls={'folder-'+f.icon}
                  title={f.label} aria-label={f.label} onClick={()=>{
                    if(compact&&!menu){shrink(false);setFolder(f.label)}
                    else setFolder(open?'':f.label)
                  }}>
                  <Icon name={f.icon}/><span class="nav-label">{f.label}</span><Icon name="down" size={15}/>
                </button>
                <div id={'folder-'+f.icon} class="nav-sub" hidden={!open}>{links.map(p=>navLink(itemFor(p)))}</div>
              </div>
            })}
            {navLink(itemFor('/settings'))}
          </div>
        </nav>
        <div class="side-end">
          <a class="health-shortcut" title="View system health" aria-label="View system health" href="#/dashboard?panel=status" onClick={()=>{
            setMenu(false);
            if(at==='/dashboard?panel=status')document.getElementById('health')?.scrollIntoView({block:'center'});
          }}><i class={'lamp '+health}/><span>{health==='ok'?'Systems operational':health==='off'?'Checking status':'Review system alerts'}</span></a>
          <div class="side-art" aria-hidden="true"></div>
        </div>
      </aside>
      <div class="window" ref={win} inert={hidden}>
        <header class="bar">
          <button type="button" class="tool rail-switch" aria-label={compact?'Expand sidebar':'Collapse sidebar'} title={compact?'Expand sidebar':'Collapse sidebar'} onClick={()=>shrink(!compact)}><Icon name={compact?'expand':'collapse'} size={21}/></button>
          {brand}
          <button type="button" class="find-open" onClick={()=>setFind(true)} aria-keyshortcuts="Control+K Meta+K">
            <Icon name="search" size={18}/><span>Search bookings, customers, pages…</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform)?'⌘ K':'Ctrl K'}</kbd>
          </button>
          <div class="bar-end">
            {preview&&<span class="sandbox-tag" title="Sample data only. Changes to bookings and settings are disabled."><Icon name="test" size={15}/>Sandbox<span> · Read only</span></span>}
            <a class="tool site-tool" href="/" target="_blank" rel="noopener" title="View website" aria-label="View website"><Icon name="external" size={19}/></a>
            <Inbox light={light}/>
            <Account user={user} onSignOut={onSignOut}/>
          </div>
        </header>
        <main id="page" class="page" tabIndex={-1}>{children}</main>
      </div>
      <nav class="tabbar" aria-label="Main pages">
        {tab('/dashboard','Dashboard','dashboard')}{tab('/bookings','Bookings','bookings')}{tab('/crm','Customers','crm')}
        <button type="button" onClick={()=>{ setMenu(false);setFind(true) }}><Icon name="search" size={21}/>Search</button>
        <button type="button" aria-expanded={menu} aria-controls="admin-nav" onClick={()=>setMenu(!menu)}><Icon name={menu?'close':'menu'} size={21}/>Menu</button>
      </nav>
      {find&&<Find user={user} onClose={()=>setFind(false)}/>}
    </div>
  );
}
