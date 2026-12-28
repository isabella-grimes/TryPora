import { track } from './analytics';
/** The customer's booking page: status (updates while the ticket is issued), tickets, and the confirmation and invoice as PDF. */
import type { SearchResponse } from '@gracelink/core/schema';
import { api, esc, t, WA_ICON } from './common';
import { tc } from './stay';
import { completeBooking, moneyExact, tripHtml } from './trip';

interface PublicBooking {
  ref: string; category?: string; status: string; summary: string; offer: any; airlines?: SearchResponse['airlines']; total: { amount_minor: number; currency: string }; airline_ref: string | null;
  passengers: { name: string; type: string; tickets: string[] }[]; conditions: string[]; test_mode: boolean; created_at: number; invoice: { number: string } | null; has_pdf?: boolean;
  /** the card payment was taken by the booking partner */
  paid_to_supplier?: boolean;
  /** saved without a payment; the customer sends it to the team on WhatsApp (sent: they opened WhatsApp already) */
  request?: boolean; sent?: boolean; whatsapp_url?: string;
  /** tours */
  voucher?: { url: string; format: string } | { by_email: true }; pickup?: string; reason?: string;
}

const PENDING = new Set(['awaiting_payment', 'authorized', 'booking']);
const REF = /^GL[A-Z0-9]{8}$/;

function storedToken(ref: string): string | null {
  try { return JSON.parse(localStorage.getItem('gl_bookings') || '{}')[ref] || null; } catch { return null; }
}

export function initBooking() {
  let observed = false;
  const root = document.querySelector<HTMLElement>('[data-booking]')!;
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const params = new URLSearchParams(location.search);
  const findForm = $<HTMLFormElement>('[data-find]');
  const view = $('[data-view]');
  const err = $('[data-find-error]');
  let creds: { ref: string; token?: string; email?: string } | null = null;
  let polls = 0;
  let timer: number | undefined;

  const render = (b: PublicBooking) => {
    if (!observed && b.status === 'confirmed') { track('booking_confirmed_viewed', b.category); observed = true; }
    const pending = PENDING.has(b.status), open = b.status === 'requested';
    const tone = b.status === 'confirmed' ? 'ok' : b.status === 'failed' || b.status === 'expired' ? 'err' : 'warn';
    const c = b.category;
    // where the booking partner took the payment, "nothing was charged" would not be right
    const hosted = b.paid_to_supplier || b.request ? '.s' : '', tour = c === 'tours';
    const statusKey = open ? (b.sent ? 'bk.status.sent' : 'bk.status.requested') : b.request && b.status === 'expired' ? 'bk.status.expired.q' : `bk.status.${b.status}${hosted && (b.status === 'failed' || b.status === 'expired') ? hosted : ''}`;
    const slow = b.status === 'booking' && (tour || Date.now() - b.created_at > 10 * 60_000);
    const explain = open ? t(b.whatsapp_url ? (b.sent ? 'bk.explain.sent' : 'bk.explain.requested') : 'bk.explain.noWhatsapp') : b.request && (b.status === 'failed' || b.status === 'expired') ? t(`bk.explain.${b.status}.q`) : tour && ['cancelled', 'failed'].includes(b.status) ? tc(c, `bk.explain.${b.status}`) : b.status === 'confirmed' || b.status === 'failed' || b.status === 'needs_attention' ? (hosted && b.status === 'failed' ? t('bk.explain.failed.s') : tc(c, `bk.explain.${b.status}`)) : slow ? (hosted && !tour ? t('bk.explain.waiting.s') : tc(c, 'bk.explain.waiting')) : pending ? t('bk.explain.pending') : '';
    // a form, so what opens the booking never sits in an address
    const paper = (path: string, label: string) => `<form method="post" action="${api(path)}" class="bk-invoice">
          <input type="hidden" name="ref" value="${esc(b.ref)}">
          ${creds?.token ? `<input type="hidden" name="token" value="${esc(creds.token)}">` : `<input type="hidden" name="email" value="${esc(creds?.email || '')}">`}
          <span>${label}</span>
          <button class="btn btn-ghost" type="submit" aria-label="${esc(t('bk.downloadPdf'))}: ${label}">${esc(t('bk.downloadPdf'))}</button>
        </form>`;
    view.innerHTML = `
      ${b.test_mode ? `<p class="notice warn">${esc(b.request ? t('co.testMode.q') : tc(c, 'co.testMode'))}</p>` : ''}
      <div class="bk-head">
        <div><div class="bk-label">${esc(t('bk.ref'))}</div><div class="bk-ref" dir="ltr">${esc(b.ref)}</div></div>
        <span class="bk-status ${tone}" role="status">${pending ? '<span class="spinner" aria-hidden="true"></span>' : ''}${esc(b.status === 'authorized' || b.status === 'booking' ? tc(c, statusKey) : t(statusKey))}</span>
      </div>
      ${explain ? `<p class="bk-explain">${esc(explain)}</p>` : ''}
      ${open && b.whatsapp_url ? `<a class="btn btn-wa bk-send" href="${esc(b.whatsapp_url)}" target="_blank" rel="noopener" data-send>${WA_ICON}<span>${esc(t(b.sent ? 'bk.sendAgain' : 'bk.send'))}</span></a>` : ''}
      ${tour && b.status === 'failed' && b.reason ? `<p class="notice warn" dir="auto">${esc(b.reason)}</p>` : ''}
      ${b.voucher ? ('url' in b.voucher ? (/^https:\/\//.test(b.voucher.url) ? `<p><a class="btn btn-gold" href="${esc(b.voucher.url)}" target="_blank" rel="noopener noreferrer">${esc(t('bk.voucher'))}</a></p>` : '') : `<p class="notice">${esc(t('bk.voucherEmail'))}</p>`) : ''}
      ${b.airline_ref ? `<div class="bk-kv"><span>${esc(tc(c, 'bk.airlineRef'))}</span><strong dir="ltr">${esc(b.airline_ref)}</strong></div>` : ''}
      <div class="co-card bk-trip">${tripHtml(b.offer, b.airlines)}</div>
      ${b.pickup ? `<div class="bk-kv"><span>${esc(t('bk.pickup'))}</span><strong dir="auto">${esc(b.pickup)}</strong></div>` : ''}
      ${b.passengers.length ? `<div class="bk-pax"><h2>${esc(tc(c, 'co.passengers'))}</h2><ul>${b.passengers.map((p) => `<li><strong dir="ltr">${esc(p.name)}</strong> ${tour ? '' : `<span class="muted">${esc(t(`co.type.${p.type}`))}</span>`}${p.tickets.length ? `<div class="muted">${esc(t('bk.tickets'))}: <span dir="ltr">${p.tickets.map(esc).join(', ')}</span></div>` : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="bk-kv"><span>${esc(t(open || (b.request && !b.airline_ref) ? 'bk.totalDue' : pending && tour ? 'co.total' : 'bk.total'))}</span><strong>${esc(moneyExact(b.total.amount_minor, b.total.currency))}</strong></div>
      ${b.conditions.length ? `<details class="bk-cond"><summary>${esc(tc(c, 'co.conditions'))}</summary><ul>${b.conditions.map((c) => `<li dir="auto">${esc(c)}</li>`).join('')}</ul></details>` : ''}
      ${b.has_pdf ? paper(`/booking/pdf?lang=${document.documentElement.lang === 'ar' ? 'ar' : 'en'}`, esc(t('bk.confirmation'))) : ''}
      ${b.invoice ? paper('/booking/invoice', esc(t('bk.invoice', { number: b.invoice.number }))) : ''}
      <p class="muted">${esc(t('bk.help'))}</p>`;
    view.hidden = false;
    findForm.hidden = true;
    if (!pending) $('[data-paid]').hidden = true;
    else if (c === 'hotels' || tour) $('[data-paid]').textContent = tc(c, 'bk.thanks');
    view.querySelector('[data-send]')?.addEventListener('click', () => {
      if (!creds?.token) return;
      fetch(api('/booking/sent'), { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref: b.ref, token: creds.token }) }).catch(() => { /* only tells the team to look for the message */ });
      window.setTimeout(() => render({ ...b, sent: true }), 1500); // after the link has opened
    });
    if (pending && polls < 60) timer = window.setTimeout(load, polls++ < 10 ? 3000 : tour ? 30_000 : 6000);
  };

  async function load() {
    if (!creds) return;
    try {
      const r = await fetch(api('/booking/lookup'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...creds, lang: document.documentElement.lang === 'ar' ? 'ar' : 'en' }) });
      if (r.status === 404) { view.hidden = true; findForm.hidden = false; err.textContent = t('bk.notFound'); err.hidden = false; return; }
      if (!r.ok) throw new Error(String(r.status));
      const { booking } = (await r.json()) as { booking: PublicBooking };
      render(booking);
      // back from the card form, but the server has not heard about the payment yet
      if (paid && booking.paid_to_supplier && booking.category !== 'tours' && creds.token && (booking.status === 'awaiting_payment' || booking.status === 'expired') && told < 3) { told++; completeBooking(creds.ref, creds.token).catch(() => { /* asked again at the next check */ }); }
    } catch {
      if (polls < 60) timer = window.setTimeout(load, 8000);
    }
  }

  const ref = (params.get('ref') || '').trim().toUpperCase();
  // some banks send the customer away and back; Stripe then adds how the payment went
  const outcome = params.get('redirect_status');
  const paid = !!params.get('paid') && (!outcome || outcome === 'succeeded' || outcome === 'pending');
  let told = 0;
  if (outcome) history.replaceState(null, '', `${location.pathname}?ref=${encodeURIComponent(ref)}${paid ? '&paid=1' : ''}`); // drops the payment's secret from the address
  if (params.get('paid') && !paid) { const n = $('[data-paid]'); n.textContent = t('co.cancelled.s'); n.className = 'notice warn'; n.hidden = false; }
  if (paid) { const n = $('[data-paid]'); n.hidden = false; }
  if (REF.test(ref)) {
    $<HTMLInputElement>('[name="ref"]').value = ref;
    const token = storedToken(ref);
    if (token) { creds = { ref, token }; load(); }
  }
  findForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const f = new FormData(findForm);
    const r = String(f.get('ref') || '').trim().toUpperCase();
    const email = String(f.get('email') || '').trim();
    if (!REF.test(r) || !email) { err.textContent = t('bk.notFound'); err.hidden = false; return; }
    clearTimeout(timer);
    polls = 0;
    creds = { ref: r, token: storedToken(r) || undefined, email };
    if (!creds.token) delete creds.token;
    load();
  });
}
