/** Results page: run the search, then sort / filter / render client-side. */
import { initShortlist } from './shortlist';
import { loadingLogo } from '../lib/logo-mark';
import { sortOffers, type SortKey } from '@trypora/core/merge';
import type { NormalizedOffer, SearchResponse } from '@trypora/core/schema';
import { api, dateLabel, duration, esc, locale, money, searchStream, t, WA_ICON } from './common';
import { passHtml } from './pass';
import { activeFilters, applyFilters, noFilters, removeFilter, sliderEnd, sliderLimit, type ActiveFilter, type Filters } from './result-filters';
import { buildQuery, takeOver } from './search-query';
import { cancelBadge, payAtHotel, tc } from './stay';

const state: { resp?: SearchResponse; /** more results are still coming */ searching: boolean; sort: SortKey; leg: number; filters: Filters } = {
  searching: false, sort: 'best', leg: 0,
  filters: noFilters(),
};

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;

function offersForView(): NormalizedOffer[] {
  const r = state.resp!;
  return r.legs?.length ? r.legs[state.leg]?.offers ?? [] : r.offers;
}

function bookLink(o: NormalizedOffer) {
  return api(`/go/${encodeURIComponent(state.resp!.search_id)}/${encodeURIComponent(o.id)}`);
}

const testFare = (o: NormalizedOffer) => (o.direct?.test_mode ? `<span class="badge warn">${esc(t('results.testFare'))}</span>` : '');
/** What to know about booking this offer. */
const bookNotes = (o: NormalizedOffer) => [o.direct && (o.direct.request ? t('results.directNote.q') : tc(o.category, 'results.directNote')), o.own_booking && tc(o.category, 'results.whatsappNote')].filter(Boolean) as string[];

/** The price and the buttons; `head`: what stands above the price. */
function sideHtml(o: NormalizedOffer, head = '') {
  const price = o.display_price ?? o.price;
  const cur = o.display_currency ?? o.currency;
  const nightly = o.category === 'hotels' && o.check_in && o.check_out ? Math.max(1, Math.round((Date.parse(o.check_out) - Date.parse(o.check_in)) / 86400000)) : 0;
  const own = o.own_booking;
  const wa = (href: string, label: string, cls: string) => `<a class="btn ${cls}" href="${href}" target="_blank" rel="nofollow noopener">${WA_ICON}<span>${esc(label)}</span></a>`;
  // fares TryPora sells itself: checkout on this site (same tab), card payment, e-ticket
  const book = o.direct
    ? `<a class="btn btn-gold" href="${bookLink(o)}" rel="nofollow">${esc(t(o.category === 'tours' ? 'results.seeDates' : 'results.bookNow'))}</a>`
    : own && own.kind !== 'rule'
    ? wa(bookLink(o), t('results.bookWhatsapp'), 'btn-wa')
    : `<a class="btn btn-gold" href="${bookLink(o)}" target="_blank" rel="nofollow sponsored noopener">${esc(t('results.book', { partner: o.provider_name }))}</a>`
      + (own?.kind === 'rule' ? wa(`${bookLink(o)}?via=whatsapp`, t('results.orWhatsapp'), 'btn-wa-ghost') : '');
  return `<div class="side">
    ${head}
    <div class="amount">${o.price_basis ? `<small>${esc(t('results.from'))}</small> ` : ''}${esc(money(price, cur))}${o.price_basis === 'from_person' ? ` <small>${esc(t('results.perPerson'))}</small>` : ''}${nightly ? ` <small>${esc(t('results.total'))}</small>` : ''}</div>
    ${nightly ? `<div class="partner">${esc(money(price / nightly, cur))} ${esc(t('results.perNight'))}</div>` : ''}
    ${book}
    ${bookNotes(o).map((n, i) => `<div class="partner note">${esc(n)}${i || head ? '' : ' ' + testFare(o)}</div>`).join('')}
    ${o.alternatives?.length ? `<div class="partner">${esc(t('results.alsoOn', { n: o.alternatives.length }))}: ${o.alternatives.slice(0, 3).map((a) => `<a href="${api(`/go/${encodeURIComponent(state.resp!.search_id)}/${encodeURIComponent(a.offer_id)}`)}"${a.direct ? ' rel="nofollow"' : ' target="_blank" rel="nofollow sponsored noopener"'}>${esc(a.provider_name)} ${esc(money(a.price, cur))}</a>`).join(' · ')}</div>` : ''}
  </div>`;
}


function flightCard(o: NormalizedOffer) {
  const q = state.resp!.query, travellers = (q.adults || 0) + (q.children || 0) + (q.infants || 0);
  const head = (o.own_booking?.kind === 'own_fare' ? `<span class="badge own">${esc(t('results.ownBadge'))}</span>` : '')
    + `<small class="total">${esc(travellers > 1 ? t('results.totalFor', { n: travellers }) : t('results.totalPrice'))} ${testFare(o)}</small>`;
  return passHtml(o, state.resp!, sideHtml(o, head), bookNotes(o));
}

function hotelCard(o: NormalizedOffer) {
  const stars = o.stars ? '★'.repeat(Math.round(o.stars)) : '';
  return `<article class="offer">
    <div class="hotel">
      ${o.image ? `<img src="${esc(o.image)}" alt="" width="160" height="120" loading="lazy" decoding="async">` : '<div></div>'}
      <div>
        <h3 style="margin:0 0 .2rem;font-size:1.1rem"><bdi>${esc(o.hotel_name || o.title || '')}</bdi></h3>
        ${stars ? `<div class="stars" aria-label="${o.stars} stars">${stars}</div>` : ''}
        <div class="c" style="color:var(--muted);font-size:.9rem"><bdi>${esc([o.address, o.city].filter(Boolean).join(', '))}</bdi></div>
        ${o.room_name || o.board ? `<div style="margin-top:.3rem;font-size:.9rem"><bdi>${esc([o.room_name, o.board].filter(Boolean).join(' · '))}</bdi></div>` : ''}
        ${cancelBadge(o)}
        ${o.pay_at_hotel?.length ? `<div class="c" style="color:var(--muted);font-size:.85rem">${esc(payAtHotel(o))}</div>` : ''}
        ${o.rating != null ? `<p style="margin:.4rem 0 0"><span class="badge ok">${o.rating.toFixed(1)}/10</span> ${o.reviews ? `<span class="c" style="color:var(--muted);font-size:.85rem">(${o.reviews})</span>` : ''}</p>` : ''}
      </div>
    </div>
    ${sideHtml(o)}
  </article>`;
}

/** "3h 30m", "2h 00m – 4h 00m" or, for whole days, "4 days" */
function tourTime(o: NormalizedOffer) {
  const one = (m: number) => (m >= 1440 && m % 1440 === 0 ? new Intl.NumberFormat(locale(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(m / 1440) : duration(m));
  return !o.duration ? '' : o.duration_max && o.duration_max > o.duration ? `${one(o.duration)} – ${one(o.duration_max)}` : one(o.duration);
}

function genericCard(o: NormalizedOffer) {
  return `<article class="offer">
    <div class="hotel">
      ${o.image ? `<img src="${esc(o.image)}" alt="" width="160" height="120" loading="lazy" decoding="async">` : '<div></div>'}
      <div>
        <h3 style="margin:0 0 .2rem;font-size:1.1rem">${esc(o.title || o.provider_name)}</h3>
        <div style="color:var(--muted)">${[o.subtitle !== 'cached' ? o.subtitle : '', o.location, o.duration_text || tourTime(o)].filter(Boolean).map((x) => `<bdi>${esc(x!)}</bdi>`).join(' · ')}</div>
        ${o.rating != null ? `<span class="badge ok">${o.rating.toFixed(1)}/10</span>${o.direct && o.category === 'tours' ? ` <small style="color:var(--muted)">${o.reviews ? `(${o.reviews}) ` : ''}${esc(t('results.reviewsBy'))}</small>` : ''}` : ''}
        ${o.direct && o.category === 'tours' && o.direct.refundable ? ` <span class="badge ok">${esc(t('results.freeCancelTour'))}</span>` : ''}
      </div>
    </div>
    ${sideHtml(o)}
  </article>`;
}

const airlineName = (all: NormalizedOffer[], a: string) => all.find((o) => o.airline === a && o.airline_name)?.airline_name ?? state.resp!.airlines?.[a]?.name ?? a;

let filtersHtml = '';
function renderFilters(all: NormalizedOffer[]) {
  const box = $('[data-filters]');
  const cat = state.resp!.query.category;
  const prices = all.map((o) => o.display_price ?? o.price);
  const maxP = prices.length ? Math.ceil(Math.max(...prices)) : 0, stepP = Math.max(1, Math.round(maxP / 100)), endP = sliderEnd(maxP, 0, stepP);
  const cur = state.resp!.currency;
  let html = '';
  if (cat === 'flights') {
    const airlines = [...new Set(all.map((o) => o.airline).filter(Boolean))] as string[];
    const durs = all.map((o) => o.duration).filter((d): d is number => !!d);
    const maxD = durs.length ? Math.max(...durs) : 0, endD = sliderEnd(maxD, 60, 15);
    html += `<h3>${esc(t('results.stops'))}</h3>${[[0, 'results.direct'], [1, 'results.oneStop'], [2, 'results.twoPlus']].map(([v, k]) => `<label><input type="checkbox" data-f="stops" value="${v}" ${state.filters.stops.has(v as number) ? 'checked' : ''}> ${esc(t(k as string))}</label>`).join('')}`;
    html += `<h3>${esc(t('results.departTime'))}</h3>${['morning', 'afternoon', 'evening', 'night'].map((b) => `<label><input type="checkbox" data-f="times" value="${b}" ${state.filters.times.has(b) ? 'checked' : ''}> ${esc(t('time.' + b))}</label>`).join('')}`;
    if (airlines.length) html += `<h3>${esc(t('results.airlines'))}</h3>${airlines.map((a) => `<label><input type="checkbox" data-f="airlines" value="${esc(a)}" ${state.filters.airlines.has(a) ? 'checked' : ''}> ${esc(airlineName(all, a))}</label>`).join('')}`;
    if (maxD) html += `<h3>${esc(t('results.maxDuration'))}: <output data-out="dur">${esc(duration(state.filters.maxDuration ?? maxD))}</output></h3><input type="range" data-f="maxDuration" data-highest="${maxD}" min="60" max="${endD}" step="15" value="${state.filters.maxDuration ?? endD}">`;
  }
  if (cat === 'hotels') {
    html += `<h3>${esc(t('results.stars'))}</h3>${[5, 4, 3, 2].map((s) => `<label><input type="checkbox" data-f="stars" value="${s}" ${state.filters.stars.has(s) ? 'checked' : ''}> ${'★'.repeat(s)}</label>`).join('')}`;
    html += `<h3>${esc(t('results.minRating'))}: <output data-out="rating">${state.filters.minRating || '—'}</output></h3><input type="range" data-f="minRating" min="0" max="9" step="0.5" value="${state.filters.minRating}">`;
  }
  if (maxP) html += `<h3>${esc(t('results.maxPrice'))}: <output data-out="price">${esc(money(state.filters.maxPrice ?? maxP, cur))}</output></h3><input type="range" data-f="maxPrice" data-highest="${maxP}" min="0" max="${endP}" step="${stepP}" value="${state.filters.maxPrice ?? endP}">`;
  html += `<p><button type="button" class="link-btn" data-f-reset>${esc(t('results.reset'))}</button></p>`;
  if (html === filtersHtml && box.childElementCount) return;
  filtersHtml = html;
  const used = document.activeElement as HTMLInputElement | null; // new results must not take the keyboard away from a filter
  const again = used && box.contains(used) ? `[data-f="${used.dataset.f}"]${used.type === 'checkbox' ? `[value="${CSS.escape(used.value)}"]` : ''}` : '';
  box.innerHTML = html;
  if (again) box.querySelector<HTMLElement>(again)?.focus({ preventScroll: true });
  box.querySelectorAll<HTMLInputElement>('input[data-f]').forEach((inp) => inp.addEventListener(inp.type === 'range' ? 'input' : 'change', () => {
    const f = state.filters as any;
    const k = inp.dataset.f!;
    if (inp.type === 'checkbox') { const v = k === 'airlines' || k === 'times' ? inp.value : Number(inp.value); inp.checked ? f[k].add(v) : f[k].delete(v); }
    else {
      const value = Number(inp.value);
      f[k] = k === 'minRating' ? value : sliderLimit(value, Number(inp.max));
      const out = box.querySelector(`[data-out="${k === 'maxDuration' ? 'dur' : k === 'minRating' ? 'rating' : 'price'}"]`);
      if (out) out.textContent = k === 'maxDuration' ? duration(f[k] ?? Number(inp.dataset.highest)) : k === 'minRating' ? String(f[k] || '—') : money(f[k] ?? Number(inp.dataset.highest), cur);
    }
    renderList();
  }));
  box.querySelector('[data-f-reset]')!.addEventListener('click', () => changeFilters(() => { state.filters = noFilters(); }));
}

function changeFilters(change: () => void) {
  change();
  filtersHtml = ''; // the boxes on screen are ticked, whatever they were drawn with
  if (state.resp) { renderFilters(offersForView()); renderList(); }
}

/** Says above the list that filters hide results, which ones, and takes them off again. */
function renderActive(all: NormalizedOffer[], shown: number) {
  const box = $('[data-active-filters]'), on = activeFilters(state.filters);
  const name = ({ key, value }: ActiveFilter): string => {
    const f = state.filters;
    if (key === 'stops') return t(['results.direct', 'results.oneStop', 'results.twoPlus'][Number(value)]);
    if (key === 'times') return t('time.' + value);
    if (key === 'airlines') return airlineName(all, String(value));
    if (key === 'stars') return '★'.repeat(Number(value));
    if (key === 'minRating') return `${t('results.minRating')}: ${f.minRating}`;
    return `${t('results.' + key)}: ${key === 'maxPrice' ? money(f.maxPrice!, state.resp!.currency) : duration(f.maxDuration!)}`;
  };
  box.hidden = !on.length || !all.length;
  box.innerHTML = box.hidden ? '' : `<strong>${esc(t('results.shown', { n: shown, total: all.length }))}</strong>`
    + on.map((x, i) => `<button type="button" class="chip" data-off="${i}" aria-label="${esc(t('results.removeFilter', { name: name(x) }))}">${esc(name(x))} <span aria-hidden="true">✕</span></button>`).join('')
    + `<button type="button" class="link-btn" data-off>${esc(t('results.reset'))}</button>`;
  box.querySelectorAll<HTMLButtonElement>('[data-off]').forEach((b) => b.addEventListener('click', () => {
    changeFilters(() => { if (b.dataset.off) removeFilter(state.filters, on[Number(b.dataset.off)]); else state.filters = noFilters(); });
    (box.querySelector<HTMLElement>('button') ?? $<HTMLElement>('[data-list]')).focus({ preventScroll: true }); // the button that was pressed is gone
  }));
}

/** `arriving`: new results have come, so the cards glide; after a click they stand in their new order at once. */
function renderList(arriving = false) {
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sort]')) b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort));
  if (!state.resp) return; // still waiting for the first results
  const all = offersForView();
  const list = sortOffers(applyFilters(all, state.filters), state.sort);
  const cat = state.resp!.query.category;
  renderActive(all, list.length);
  const total = state.resp.offers.length; // the line beside it says this number as soon as the search is complete
  $('[data-result-count]').textContent = list.length !== all.length || (!state.searching && total && list.length === total) ? '' : t('results.count', { n: list.length });
  const note = document.querySelector('[data-redirect-note]');
  const allTeam = state.resp!.offers.length > 0 && state.resp!.offers.every((o) => o.own_booking && o.own_booking.kind !== 'rule' && !o.alternatives?.length);
  if (note) note.textContent = t(allTeam ? 'results.redirectNoteTeam' : state.resp!.offers.some((o) => o.direct?.request) ? 'results.redirectNoteDirect.q' : state.resp!.offers.some((o) => o.direct || o.alternatives?.some((a) => a.direct)) ? (cat === 'hotels' ? 'results.redirectNoteDirect.h' : cat === 'tours' ? 'results.redirectNoteDirect.t' : 'results.redirectNoteDirect') : state.resp!.offers.some((o) => o.own_booking) ? 'results.redirectNoteOwn' : 'results.redirectNote');
  // "fastest" only means something where offers have a duration
  $('[data-sort-fastest]').hidden = !(cat === 'flights' || cat === 'transfers' || all.some((o) => o.duration));
  // sort button sub-labels: cheapest price / fastest duration for each sort
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sort]')) {
    const top = sortOffers(applyFilters(all, state.filters), b.dataset.sort as SortKey)[0];
    const sub = b.querySelector('small');
    const parts = top ? [money(top.display_price ?? top.price, state.resp!.currency), ...(top.duration && cat === 'flights' ? [duration(top.duration)] : [])] : [];
    if (sub) sub.innerHTML = parts.map((x) => `<span>${esc(x)}</span>`).join(' · '); // (a narrow button breaks between them)
  }
  const box = $('[data-list]');
  const noPartner = !state.resp!.providers.length;
  $('.results-layout').classList.toggle('no-partner', noPartner);
  if (noPartner) { box.innerHTML = askTeam(); return; }
  if (!all.length) {
    if (state.searching) showPlaceholders(box, cat === 'flights');
    else box.innerHTML = askTeam('results.empty');
    return;
  }
  if (!list.length) { box.innerHTML = `<p class="notice">${esc(t('results.none'))}</p>`; return; }
  listed = list.slice(0, 150);
  drawCards(box, arriving ? 'arriving' : 'chosen');
}

/** Keep the same reveal while providers stream empty updates. The first result replaces it. */
function showPlaceholders(box: HTMLElement, flights: boolean) {
  if (!box.querySelector('.tp-loading')) {
    box.innerHTML = loadingLogo + '<div class="skeleton"></div>'.repeat(2);
  }
  for (const card of box.querySelectorAll('.skeleton')) card.classList.toggle('pass-skeleton', flights);
}
const drawn = new WeakMap<Element, string>();

/** What the list shows, and how much of it is drawn: all of it at once would keep a phone busy. */
const PORTION = 12;
let listed: NormalizedOffer[] = [], drawnTo = PORTION;

/** The end of a list with more to draw. Scrolling presses it long before it can be seen. */
let end: HTMLButtonElement | undefined, near: IntersectionObserver;
function endOfList(box: HTMLElement) {
  if (end) return end;
  const grow = () => {
    if (!end!.isConnected) return; // the list has just made room for a message or another search
    drawnTo += PORTION;
    drawCards(box, 'scrolled');
  };
  near = new IntersectionObserver((e) => { if (e[e.length - 1].isIntersecting) grow(); }, { rootMargin: '0px 0px 150% 0px' });
  end = document.createElement('button');
  end.type = 'button';
  end.className = 'btn btn-ghost list-end';
  end.textContent = t('results.showMore');
  end.addEventListener('click', () => { const last = end!.previousElementSibling; grow(); last?.nextElementSibling?.querySelector('a')?.focus(); });
  return end;
}

/**
 * Draws the list. Cards that are already there stay the same elements, with the photos they have loaded and the
 * keyboard focus. When the top of the list is out of sight, what the visitor is looking at stays where it is;
 * otherwise cards that make room for better offers glide to their new place.
 */
function drawCards(box: HTMLElement, why: 'arriving' | 'chosen' | 'scrolled') {
  const have = new Map<string, HTMLElement>(), seen: { el: HTMLElement; top: number }[] = []; // seen: the cards on screen, from the top
  const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0, atTop = box.getBoundingClientRect().top >= header;
  let below = false;
  for (const el of box.querySelectorAll<HTMLElement>(':scope > [data-id]')) {
    have.set(el.dataset.id!, el);
    if (below) continue;
    const { top, bottom } = el.getBoundingClientRect();
    if (top > innerHeight) below = true; else if (bottom > header) seen.push({ el, top });
  }
  const focus = box.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const card = focus?.closest<HTMLElement>('[data-id]'), nth = card ? [...card.querySelectorAll('a')].indexOf(focus as HTMLAnchorElement) : -1;

  // enough for the screen, and always as far as the card with the focus and the ones that have to stay where they are
  if (why === 'chosen' && atTop) drawnTo = PORTION + seen.length;
  const stay = new Set([card, ...(atTop ? [] : seen.map(({ el }) => el))].map((el) => el?.dataset.id));
  listed.forEach((o, i) => { if (stay.has(o.id)) drawnTo = Math.max(drawnTo, i + 1 + PORTION); });

  const cards = listed.slice(0, drawnTo).map((o) => {
    const html = o.category === 'flights' ? flightCard(o) : o.category === 'hotels' ? hotelCard(o) : genericCard(o);
    const old = have.get(o.id);
    old?.classList.remove('is-new');
    if (old && drawn.get(old) === html) return old;
    const box = document.createElement('template');
    box.innerHTML = html;
    const el = box.content.firstElementChild as HTMLElement;
    el.dataset.id = o.id;
    if (why === 'arriving' && have.size && !old) el.classList.add('is-new');
    drawn.set(el, html);
    return el;
  });

  const all: HTMLElement[] = cards.length < listed.length ? [...cards, endOfList(box)] : cards, keep = new Set<Element>(all);
  for (const el of [...box.children]) if (!keep.has(el)) el.remove();
  let at = box.firstElementChild;
  for (const el of all) if (el === at) at = at.nextElementSibling; else box.insertBefore(el, at);
  if (end) { near.unobserve(end); if (keep.has(end)) near.observe(end); } // looks again whether it is near
  if (why === 'scrolled') return; // nothing above has changed

  const kept = seen.filter(({ el }) => keep.has(el));
  if (!atTop && kept[0]) scrollBy({ top: kept[0].el.getBoundingClientRect().top - kept[0].top, behavior: 'instant' });
  if (why === 'arriving' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const [el, by] of kept.map(({ el, top }) => [el, top - el.getBoundingClientRect().top] as const)) {
      if (Math.abs(by) > 1) el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 400, easing: 'ease-out' });
    }
  }
  if (card && nth >= 0 && document.activeElement !== focus) cards.find((el) => el.dataset.id === card.dataset.id)?.querySelectorAll('a')[nth]?.focus({ preventScroll: true });
}

/**
 * New results wait while the visitor is busy in the list or the filters, so that nothing moves away under their finger
 * or pointer: until they have rested for a moment, but not for ever.
 */
function whenAtRest(show: () => void): { soon(): void; now(): void; stop(): void } {
  const REST = 900, LONGEST = 5000;
  let busy = 0, pressed = false, asked = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const note = () => { busy = performance.now(); };
  const area = $('.results-layout');
  for (const e of ['pointermove', 'wheel', 'keydown', 'input']) area.addEventListener(e, note, { passive: true });
  area.addEventListener('pointerdown', () => { pressed = true; note(); }, { passive: true });
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { if (pressed) note(); pressed = false; }, { passive: true });
  addEventListener('scroll', note, { passive: true });
  const stop = () => { clearTimeout(timer); timer = undefined; };
  const now = () => { stop(); show(); };
  const check = () => {
    timer = undefined;
    const t = performance.now(), rest = t - busy;
    if (pressed || (busy && rest < REST && t - asked < LONGEST)) timer = setTimeout(check, Math.max(50, REST - rest)); else now();
  };
  return { soon() { if (!timer) { asked = performance.now(); check(); } }, now, stop };
}

/**
 * No partner is switched on for this category yet (e.g. hotels before a hotel API is connected), or none found anything:
 * offer to send the request to the team on WhatsApp, pre-filled with what the traveller searched.
 */
function askTeam(text = 'results.noPartner'): string {
  const p = new URLSearchParams(location.search);
  const cat = p.get('category') || 'flights';
  const [adults, rooms] = (p.get('guests') || '2:1').split(':');
  const vars = { place: p.get('location') || p.get('dest') || '', in: p.get('checkin') || '', out: p.get('checkout') || '', adults: adults || '2', rooms: rooms || '1' };
  const what = cat === 'hotels' || cat === 'cars' || cat === 'tours'
    ? t(cat === 'hotels' ? 'wa.hotel' : cat === 'cars' ? 'wa.car' : 'wa.tour', vars)
    : [t(`tab.${cat}`), summary(p), p.get('depart') || p.get('checkin') || ''].filter(Boolean).join(', ');
  const base = document.querySelector<HTMLAnchorElement>('a.wa')?.href;
  const link = base ? `<a class="btn btn-wa" href="${esc(base + '?text=' + encodeURIComponent(t('wa.request', { what })))}" target="_blank" rel="noopener">${WA_ICON}<span>${esc(t('results.askTeam'))}</span></a>` : '';
  return `<div class="notice ask-team"><p>${esc(t(text))}</p>${link}</div>`;
}

function renderProviders() {
  const r = state.resp!;
  $('[data-providers]').innerHTML = `<strong>${esc(t('results.providers'))}:</strong> ` + r.providers.map((p) =>
    `<span title="${esc(p.error || '')}">${esc(p.provider_name)} ${p.status === 'searching' ? '… ' + (p.count || '') : p.status === 'ok' || p.status === 'cached' ? '✓ ' + p.count : '—'}</span>`).join('');
}

function renderLegTabs() {
  const r = state.resp!;
  const box = $('[data-leg-tabs]');
  if (!r.legs?.length) { box.innerHTML = ''; return; }
  const html = r.legs.map((l, i) => `<button type="button" class="chip ${i === state.leg ? 'on' : ''}" data-leg="${i}">${esc(t('results.leg', { n: i + 1 }))}: ${esc(l.leg.origin)} → ${esc(l.leg.destination)} · ${esc(dateLabel(l.leg.date, { day: 'numeric', month: 'short' }))}</button>`).join('');
  if (drawn.get(box) === html) return;
  drawn.set(box, html);
  box.innerHTML = html;
  box.querySelectorAll<HTMLButtonElement>('[data-leg]').forEach((b) => b.addEventListener('click', () => { state.leg = Number(b.dataset.leg); renderLegTabs(); renderFilters(offersForView()); renderList(); }));
}

function summary(p: URLSearchParams) {
  const cat = p.get('category') || 'flights';
  if (cat === 'flights') {
    if (p.get('trip') === 'multi') return (p.get('legs') || '').split(',').map((l) => l.split('-').slice(0, 2).join(' → ')).join(' · ');
    return [p.get('from'), p.get('to')].filter(Boolean).join(' → ');
  }
  return p.get('location') || '';
}

export async function initResults() {
  initShortlist($<HTMLElement>('[data-list]'), () => listed);
  const p = new URLSearchParams(location.search);
  $('[data-summary]').textContent = summary(p);
  const meta = [p.get('depart') || p.get('checkin'), p.get('return') || p.get('checkout')].filter(Boolean).map((d) => dateLabel(d!)).join(' – ');
  $('[data-summary-meta]').textContent = meta;
  // on phones, results come first; filters stay one tap away
  if (matchMedia('(max-width: 979px)').matches) $('[data-filters-box]').removeAttribute('open');
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sort]')) b.addEventListener('click', () => { state.sort = b.dataset.sort as SortKey; renderList(); });
  document.body.style.overflowAnchor = 'none'; // drawCards keeps the list in place itself, also in browsers that do not
  let current: AbortController | undefined, newest: SearchResponse;
  const status = $('[data-status]');
  const updates = whenAtRest(() => { state.resp = newest; renderProviders(); renderLegTabs(); renderFilters(offersForView()); renderList(true); });
  const busy = (on: boolean, text = '') => { state.searching = on; $('.results-layout').classList.toggle('is-searching', on); status.textContent = text; };
  const run = async () => {
    current?.abort(); // e.g. the currency was changed while searching
    updates.stop();
    const mine = (current = new AbortController()), query = buildQuery(p);
    const given = (k: string) => (p.get(k) || '').split(',').filter(Boolean).length;
    if (query.category === 'flights' && (given('childAges') !== query.children || given('infantAges') !== query.infants)) {
      // a link from before ages were asked: open the form instead of showing an error
      $<HTMLDetailsElement>('[data-edit-search]').open = true;
      $('[data-list]').innerHTML = `<p class="notice">${esc(t('results.ages'))}</p>`;
      return busy(false);
    }
    const found = takeOver<SearchResponse>(query), least = found?.result?.offers.length ?? 0; // from the page before
    let shown = false;
    const show = (r: SearchResponse, last = false) => {
      if (current !== mine || (!last && r.offers.length < least)) return;
      newest = r;
      // this line is also what screen readers say: the list is too long to be read out each time it changes
      if (last) busy(false, r.offers.length ? t('results.done', { n: r.offers.length }) : ''); else busy(true, t('results.more'));
      if (shown) updates.soon(); else updates.now();
      shown = true;
    };
    state.leg = 0;
    state.resp = undefined;
    drawnTo = PORTION;
    filtersHtml = '';
    showPlaceholders($('[data-list]'), query.category === 'flights');
    busy(true, t('results.searching'));
    if (found?.result) show(found.result, found.done);
    if (found?.done) return;
    try {
      const ask = () => searchStream<SearchResponse>(query, show, mine.signal, found && 'rest');
      // a lost connection, e.g. on a train: once more; the server has kept the results or is still searching
      const all = await ask().catch(async (e) => {
        if (current !== mine || (e as any).status) throw e;
        await new Promise((r) => { setTimeout(r, 1000); });
        return ask();
      });
      show(all, true);
    } catch (e) {
      if (current !== mine) return;
      const text = (e as any).body?.issues?.[0]?.message || ((e as any).status && (e as Error).message) || t('results.error');
      busy(false, shown ? text : ''); // what has come stays
      if (!shown) $('[data-list]').innerHTML = `<p class="notice">${esc(text)}</p>`;
    }
  };
  await run();
  window.addEventListener('gl:currency', () => { state.filters.maxPrice = undefined; run(); });
}
