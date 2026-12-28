/** Quick search (Ctrl+K): every page, and the bookings and customers that match. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { can, get, type User } from './api';
import { Icon } from './icons';
import { MENU } from './menu';

interface Hit { href: string; label: string; more?: string; icon: string; kind: string }

export default function Find({ user, onClose }: { user: User; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: '', hits: [] });
  const [failed, setFailed] = useState(false);
  useEffect(() => { box.current?.showModal(); }, []);

  const pages = useMemo<Hit[]>(() => MENU.flatMap((g) => g.items).filter((n) => !n.min || can(user, n.min)).flatMap((n) => [
    { href: '#' + n.path, label: n.label, icon: n.icon, kind: 'Pages', words: `${n.label} ${n.words ?? ''}` },
    ...(n.parts ?? []).map(([path, label, words]) => ({ href: '#' + path, label, more: n.label, icon: n.icon, kind: 'Pages', words: `${label} ${n.label} ${words ?? ''}` })),
  ]).concat([{ href: '#/account', label: 'My account', icon: 'user', kind: 'Pages', words: 'my account password authenticator app two-step' }]), [user]);

  const word = q.trim().toLowerCase();
  const here = useMemo(() => {
    if (!word) return pages.filter((p) => !p.more).slice(0, 8);
    const parts = word.split(/\s+/);
    const score = (p: Hit) => { const l = p.label.toLowerCase(); return l.startsWith(word) ? 0 : l.includes(word) ? 1 : 2; };
    return pages.filter((p: any) => parts.every((x) => p.words.toLowerCase().includes(x))).sort((a, b) => score(a) - score(b)).slice(0, 6);
  }, [word, pages]);

  useEffect(() => {
    setAt(0);
    if (word.length < 2) return;
    let old = false;
    const t = setTimeout(() => get(`/find?q=${encodeURIComponent(word)}`).then((r) => {
      if (old) return;
      setFailed(false);
      setFound({ q: word, hits: [
        ...r.bookings.map((b: any): Hit => ({ href: `#/bookings/${b.id}`, label: `${b.ref} ${b.lead_name}`, more: b.summary + (b.test_mode ? ' (test)' : ''), icon: b.category in { flights: 1, hotels: 1, tours: 1 } ? b.category : 'bookings', kind: 'Bookings' })),
        ...r.contacts.map((c: any): Hit => ({ href: `#/crm/${c.id}`, label: c.name, more: [c.email, c.city].filter(Boolean).join(', '), icon: 'user', kind: 'Customers' })),
      ] });
    }, () => { if (!old) setFailed(true); }), 180);
    return () => { old = true; clearTimeout(t); };
  }, [word]);

  const hits = [...here, ...(word.length >= 2 ? found.hits : [])];
  const waiting = word.length >= 2 && found.q !== word && !failed;
  const go = (h?: Hit) => { if (h) { location.hash = h.href.slice(1); onClose(); } };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = hits.length && (at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
      setAt(n);
      document.getElementById(`find-${n}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); go(hits[at]); }
  };
  return (
    <dialog ref={box} class="find" aria-label="Search" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current?.close(); }}>
      <div class="flex items-center gap-3 border-b px-4">
        <Icon name="search" />
        <input type="search" class="find-in" placeholder="A page, booking reference, name or email" value={q} autofocus role="combobox" list={undefined} aria-expanded="true" aria-controls="find-list" aria-activedescendant={hits.length ? `find-${at}` : undefined} aria-label="Search pages, bookings and customers" autocomplete="off" spellcheck={false}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={keys} />
        <button type="button" class="b sm" onClick={() => box.current?.close()}>Close</button>
      </div>
      <div id="find-list" role="listbox" aria-label="Results" class="max-h-[min(26rem,60dvh)] overflow-y-auto p-2">
        {hits.map((h, i) => (
          <>
            {hits[i - 1]?.kind !== h.kind && <div role="presentation" class="px-3 pt-2.5 pb-1 text-sm text-muted">{h.kind}</div>}
            <a id={`find-${i}`} role="option" aria-selected={i === at} href={h.href} tabIndex={-1} class={'find-hit' + (i === at ? ' on' : '')} onMouseMove={() => at !== i && setAt(i)} onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(h); } }}>
              <Icon name={h.icon} /> <span class="shrink-0 font-semibold">{h.label}</span> {h.more && <span class="truncate text-muted">{h.more}</span>}
            </a>
          </>
        ))}
        {!hits.length && !waiting && <p class="m-0 px-3 py-6 text-center text-muted">{failed ? 'The search did not work. Try again.' : 'Nothing found. Try a booking reference, a name or an email address.'}</p>}
        {!hits.length && waiting && <p class="m-0 px-3 py-6 text-center text-muted" role="status">Searching…</p>}
      </div>
    </dialog>
  );
}
