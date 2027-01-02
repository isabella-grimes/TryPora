/**
 * The take-off from the home page: the loading screen of a search. When Search is pressed, the nose goes up, the sea sinks
 * away with the search box, and the camera climbs through the clouds into space, all by itself, while every partner is
 * asked. It stays there until all have answered. Then the results page opens by itself, with all results in their order
 * (search-query.ts: handOver). A search that is complete early makes the flight faster; with a very slow partner the
 * results page opens with what has come, and gets the rest there.
 *
 * There is nothing to press on the way. Escape and Android's Back stop it and fly back down to the search box.
 */
import type { SearchResponse } from '@trypora/core';
import { sortOffers } from '@trypora/core/merge';
import { loadingLogo } from '../lib/logo-mark';
import { dateLabel, locale, logoUrl, searchStream, t } from './common';
import { pace } from './pace';
import { buildQuery, handOver } from './search-query';
import { SPACE, track, type Keys, type SpaceScene } from './space-scene';

/** What the search form (search-form.ts) sends with its `gl:search` event. */
export interface Trip { params: URLSearchParams; /** the results page */ href: string; /** what the traveller chose, as the form shows it */ places: string[] }

/** Where the camera is after so many seconds: 1 by the sea, in the clouds from about 0.875 to 0.835, SPACE at the end. */
const WAY: Keys = [[0, 1], [0.9, 0.995], [1.6, 0.95], [2.2, 0.9], [2.9, 0.835], [3.5, 0.745], [4.3, 0.6], [5.6, SPACE]];
/** The nose: 1 when it is so far up that the sea has left the picture. Then it comes down again: the camera flies into the
 *  clouds, and looks back on them once it is above. */
const NOSE: Keys = [[0, 0], [0.35, 0.03], [0.7, 0.17], [1.05, 0.47], [1.4, 0.86], [1.7, 1], [2.2, 0.72], [2.7, 0.35], [3.2, 0.1], [3.7, 0]];
const GONE = 1.7, SPACE_AT = 5.6;      // seconds: the sea is out of the picture; the camera has arrived
const ENOUGH = 10, LONGEST = 15;       // seconds: from then on some results are enough; the results page opens in any case
const HURRY = 1.8, BACK = 3.6;         // how much faster it goes when the search is complete, and on the way back down
/** For testing: ?takeoff=3.5 holds the flight that many seconds after its start. */
const held = () => Number(/[?&]takeoff=([\d.]+)/.exec(location.search)?.[1] ?? 0);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { className, textContent: text });

/** On this page while it is being left: where the browser can do that, the last picture turns into the results page. */
const FADE = el('style', '', '@view-transition { navigation: auto; }');

let flight: { again(trip: Trip): void } | null = null;

export function takeOff(scene: SpaceScene, stage: HTMLElement, trip: Trip): void {
  if (flight) flight.again(trip); else flight = fly(scene, stage, trip, () => { flight = null; });
}

function fly(scene: SpaceScene, stage: HTMLElement, first: Trip, over: () => void) {
  const root = document.documentElement, box = document.querySelector<HTMLElement>('.home-top')!;
  const ground = [box, ...document.querySelectorAll<HTMLElement>('.coast, .site-footer')], pressed = document.activeElement as HTMLElement | null;
  // how far the sea has to sink, and how far that is for the camera (which sees the sky move down with it)
  const lift = scrollY, sea = document.querySelector('.sea')?.getBoundingClientRect().top ?? innerHeight / 2;
  const sink = innerHeight - sea + 24, nose = Math.max(0, sink - lift) / (stage.offsetHeight / 2);
  if (innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable'; // nothing moves sideways as the scroll bar goes
  root.classList.add('aloft');

  let at = 0, rate = 1, down = false, last = 0, landed = false;
  let search = newSearch(first);

  /** Everything on the page as it is `at` seconds after the start. */
  const pose = () => {
    const up = track(NOSE, at), gone = at >= GONE, y = gone ? 1 : up;
    pace.aloft = Math.max(0.001, at);
    scene.climb(track(WAY, at), up * nose);
    stage.style.transform = lift && !gone ? `translate3d(0, ${(-lift * (1 - y)).toFixed(1)}px, 0)` : '';
    for (const e of ground) { e.style.transform = `translate3d(0, ${(y * sink).toFixed(1)}px, 0)`; e.style.visibility = gone ? 'hidden' : ''; }
    box.style.opacity = String(Math.max(0, Math.min(1, 1.15 - 1.9 * at)));
  };
  const land = () => {
    if (landed) return;
    landed = true;
    at = 0;
    pose();
    for (const e of [...ground, stage]) e.style.transform = e.style.visibility = e.style.opacity = '';
    FADE.remove();
    root.classList.remove('aloft');
    pressed?.focus({ preventScroll: true });
    root.style.scrollbarGutter = '';
    pace.aloft = 0;
    removeEventListener('pageshow', back);
    dispatchEvent(new Event('gl:landed'));
    over();
  };
  /** The browser's Back button has brought this page back as it was left: in space. */
  const back = (e: PageTransitionEvent) => { if (e.persisted) { search.close(); land(); } };
  addEventListener('pageshow', back);

  const tick = (now: number) => {
    if (landed) return;
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0);
    last = now;
    rate += ((down ? -BACK : search.complete() ? HURRY : 1) - rate) * Math.min(1, dt * 4);
    at = Math.max(0, Math.min(SPACE_AT, held() || SPACE_AT, at + dt * rate));
    pose();
    if (down && at === 0) return land();
    if (at === SPACE_AT) search.arrived();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  function newSearch(trip: Trip) {
    const query = buildQuery(trip.params), ctrl = new AbortController();
    let found: SearchResponse | undefined, done = false, there = false, late = false, over = false;
    const { say, close } = overlay(trip, () => { stop(); close(); down = true; });

    const stop = () => { over = true; for (const t of timers) clearTimeout(t); ctrl.abort(); }; // (the server goes on with it: the results page joins in)
    const leave = (asked = true) => {
      if (!over && asked) handOver(query, found, done);
      stop();
      document.head.append(FADE);
      location.href = trip.href;
    };
    const look = () => { if (!over && there && !held() && (done || (late && found?.offers.length))) leave(); };
    const show = (r: SearchResponse) => {
      if (over) return;
      found = r;
      say(r.offers.length, done);
      pictures(r, done);
      look();
    };
    const timers = [setTimeout(() => { late = true; look(); }, ENOUGH * 1000), setTimeout(() => { if (!held()) leave(); }, LONGEST * 1000)];
    // (if it fails, the results page asks once more, and says so if something is wrong)
    searchStream<SearchResponse>(query, show, ctrl.signal, 'first').then((r) => { done = true; show(r); }, () => { if (!over && !held()) leave(false); });
    prepare(trip.href);
    return { complete: () => done, arrived() { if (!there) { there = true; look(); } }, close() { stop(); close(); } };
  }

  return {
    /** Search was pressed again on the way down. */
    again(trip: Trip) { down = false; search = newSearch(trip); },
  };
}

/** The results page and its files, so that it opens at once. Nothing is lost if this does not work. */
async function prepare(href: string): Promise<void> {
  try {
    const page = await (await fetch(href, { priority: 'low' })).text();
    for (const file of new Set(page.match(/\/_astro\/[\w.-]+\.(?:js|css)/g))) fetch(file, { priority: 'low' }).catch(() => { /* see above */ });
  } catch { /* see above */ }
}

/** The logos and photos of the first results, so that their cards are complete when the results page opens. */
const fetched = new Set<string>();
function pictures(r: SearchResponse, done: boolean): void {
  for (const o of sortOffers(r.legs?.[0]?.offers ?? r.offers, 'best').slice(0, 5)) {
    // (photos are large, so only when it is clear which ones come first)
    const of = o.category === 'flights' ? [o.airline, o.return_airline].map((c) => (c && r.airlines?.[c]?.logo ? logoUrl(c) : '')) : [done ? o.image : ''];
    for (const src of of) if (src && !fetched.has(src)) { fetched.add(src); new Image().src = src; }
  }
}

/** What is said on the way: where to, when, and how many results there are already. `edit`: the traveller wants the form back. */
function overlay(trip: Trip, edit: () => void) {
  const dialog = el('dialog', 'ascent'), inner = el('div', 'container'), route = el('h2');
  route.id = 'ascent-route';
  route.tabIndex = -1;
  route.autofocus = true; // so that the page behind does not have it
  trip.places.forEach((place, i) => route.append(i ? (locale() === 'ar' ? ' ← ' : ' → ') : '', el('bdi', '', place)));
  dialog.setAttribute('aria-labelledby', route.id);
  const p = trip.params, legs = (p.get('legs') || '').split(',').map((l) => l.split('-')[2]?.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3'));
  const dates = [p.get('depart') || p.get('checkin') || legs[0], p.get('return') || p.get('checkout') || (legs.length > 1 && legs[legs.length - 1])];
  const when = el('p', 'ascent-when', dates.filter(Boolean).map((d) => dateLabel(d as string)).join(' – '));
  const state = el('p', 'ascent-state'), count = el('span'), said = el('span', '', t('results.searching'));
  said.setAttribute('role', 'status');
  state.append(said, count);
  const bar = el('div', 'search-progress');
  bar.setAttribute('aria-hidden', 'true');
  // back to the form: by Escape, or by Android's Back, which may close it without asking first
  let open = true;
  const back = () => { if (open) edit(); };
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); back(); });
  dialog.addEventListener('close', back);
  inner.innerHTML = loadingLogo;
  inner.append(route, when, state, bar);
  dialog.append(inner);
  document.body.append(dialog);
  dialog.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => { if (open) dialog.classList.add('on'); }));
  const say = (n: number, done: boolean) => {
    if (done && n) said.textContent = t('results.done', { n });
    count.textContent = n && !done ? t('takeoff.found', { n }) : '';
    dialog.classList.toggle('done', done);
  };
  return { say, close() { open = false; dialog.classList.remove('on'); setTimeout(() => { dialog.close(); dialog.remove(); }, 200); } };
}
