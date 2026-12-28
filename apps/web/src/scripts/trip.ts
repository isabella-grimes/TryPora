/** What the checkout, the tour page and the booking page have in common: the trip as people booked it, and its booking. */
import type { NormalizedOffer, SearchResponse } from '@gracelink/core/schema';
import { api, dateLabel, duration, esc, listed, localeHref, moneyAs, t, timeOf } from './common';
import { airlineHtml, byHtml, flightsOf, numberHtml, otherBack, stopsText, type Flight } from './pass';
import { cancelBadge, payAtHotel } from './stay';
import { bookedTourHtml } from './tour-view';

/** Tells the server the supplier has the payment. Harmless to repeat: the supplier checks the payment itself. */
export function completeBooking(ref: string, token: string, paymentToken?: string): Promise<Response> {
  return fetch(api('/checkout/complete'), { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref, token, ...(paymentToken ? { payment_token: paymentToken } : {}) }) });
}

export const moneyExact = (minor: number, currency: string) => moneyAs(minor / 100, currency, { currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Bookings made in this browser: ref → access token (lets the customer reopen the booking page). */
export function rememberBooking(ref: string, token: string) {
  try {
    const all = JSON.parse(localStorage.getItem('gl_bookings') || '{}');
    all[ref] = token;
    localStorage.setItem('gl_bookings', JSON.stringify(all));
  } catch { /* private mode: the customer can still look the booking up by email */ }
}

function legHtml(label: string, f?: Flight) {
  if (!f?.dep) return '';
  return `<div class="co-leg">
    <div class="co-leg-h"><span><b>${esc(label)}</b> ${esc(dateLabel(f.dep, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</span> ${numberHtml(f.no)}</div>
    <div class="itin">
      <div><div class="t">${esc(timeOf(f.dep))}</div><div class="c">${esc(f.from || '')}</div></div>
      <div class="mid">${esc(duration(f.mins))}<div class="line"></div>${esc(stopsText(f.stops))}${f.via ? ` <bdi>${esc(f.via)}</bdi>` : ''}</div>
      <div style="text-align:end"><div class="t">${esc(timeOf(f.arr))}</div><div class="c">${esc(f.to || '')}</div></div>
    </div>
    ${byHtml(f.by)}
  </div>`;
}

function stayHtml(o: NormalizedOffer) {
  const day = (d?: string) => esc(dateLabel(d || '', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const nights = o.check_in && o.check_out ? Math.max(1, Math.round((Date.parse(o.check_out) - Date.parse(o.check_in)) / 86400000)) : 0;
  const due = payAtHotel(o);
  return `${o.image ? `<img class="co-hotel-img" src="${esc(o.image)}" alt="" width="640" height="300" loading="lazy" onerror="this.remove()">` : ''}
    <div class="airline"><bdi>${esc(o.hotel_name || '')}</bdi>${o.stars ? `<span class="stars" aria-label="${esc(String(o.stars))} stars">${'★'.repeat(Math.min(5, Math.round(o.stars)))}</span>` : ''}</div>
    ${o.address || o.city ? `<p class="muted co-stay-p"><bdi>${esc([o.address, o.city].filter(Boolean).join(', '))}</bdi></p>` : ''}
    <div class="co-leg co-stay"><div><div class="co-leg-h">${esc(t('co.checkin'))}</div>${day(o.check_in)}</div><div><div class="co-leg-h">${esc(t('co.checkout'))}</div>${day(o.check_out)}</div></div>
    <p class="muted co-stay-p">${esc(listed(nights ? t('co.nights', { n: nights }) : '', o.rooms ? t('co.stay', { rooms: o.rooms, guests: o.guests || o.rooms }) : ''))}</p>
    ${o.room_name || o.board ? `<p class="co-stay-p"><bdi>${esc([o.room_name, o.board].filter(Boolean).join(', '))}</bdi></p>` : ''}
    ${cancelBadge(o)}
    ${due ? `<p class="muted co-stay-p">${esc(due)}</p>` : ''}`;
}

export function tripHtml(o: NormalizedOffer, airlines?: SearchResponse['airlines']) {
  if (o.category === 'hotels') return stayHtml(o);
  if (o.category === 'tours') return bookedTourHtml(o as Parameters<typeof bookedTourHtml>[0]);
  const [there, home] = flightsOf(o);
  return `${airlineHtml(airlines, o.airline, o.airline_name)}
    ${legHtml(t('co.outbound'), there)}
    ${home && otherBack(o) ? airlineHtml(airlines, o.return_airline, o.return_airline_name) : ''}
    ${legHtml(t('co.return'), home)}
    ${o.baggage ? `<p class="muted">${esc(t('results.baggage'))}: <bdi>${esc(o.baggage)}</bdi></p>` : ''}`;
}

/** The terms page set in the admin panel: only a path on this site or an https:// page (the server checks this too). */
export function termsHref(url: string): string | null {
  return /^\/(?![\/\\])\S*$/.test(url) ? localeHref(url) : /^https:\/\/[^\s/?#\\]+(?:[/?#]\S*)?$/i.test(url) ? url : null;
}
