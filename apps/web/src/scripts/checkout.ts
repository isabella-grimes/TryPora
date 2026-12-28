import { track } from './analytics';
/**
 * Checkout for flights and hotels GraceLink sells itself: re-check the price, collect passengers (or one guest per room) and contact,
 * then hand over to Stripe Checkout, or, when LiteAPI takes the payment, show its card form (Stripe Elements, in a
 * frame from Stripe) on this page. Card details never touch this site.
 *
 * Each passenger has a card in the airline's colours that fills in like a boarding pass, and folds up when it is
 * complete. The page checks with the server's own rules (@gracelink/core/passenger); form.ts has the boxes.
 */
import type { NormalizedOffer, SearchResponse } from '@gracelink/core/schema';
import { ageOn, NAME, PASSPORT, passengerProblems, pricedAges, type PassengerProblem } from '@gracelink/core/passenger';
import { api, checkoutHeaders, dateLabel, esc, getJson, listed, localeHref, t } from './common';
import {
  chosenText, choiceBox, countryOptions, dateBox, dateSays, EMAIL_BOX, fine, focusFirstError, goTo, LATIN, look, lookEmail, lookPhone, noteEmail, notePhone, phoneBox, phoneOf, selectBox, setErr, setNote, setOk, tell, textBox, TICK, tidyName, tidyPassport, valueOf, wire, type Looks,
} from './form';
import { guard } from './human';
import { airlineColours, flightsOf } from './pass';
import { passportPictures, pictureField } from './passport-picture';
import { tc } from './stay';
import { completeBooking, moneyExact, rememberBooking, termsHref, tripHtml } from './trip';

interface Quote {
  search_id: string; offer_id: string; category: string; offer: NormalizedOffer; airlines?: SearchResponse['airlines']; sell_minor: number; currency: string; price_changed: boolean;
  passenger_types: string[]; childAges?: number[]; infantAges?: number[]; documents_required: boolean; nationality_required?: boolean; nationalities?: string[]; conditions: string[]; expires_at?: string;
  first_departure: string; last_departure: string; test_mode: boolean; terms_url: string; paid_to_supplier?: boolean;
  /** nothing is paid here: the booking is saved, and the customer sends it to the team on WhatsApp */
  request?: boolean;
}

/** A card payment the supplier takes (LiteAPI's Payment SDK). */
interface HostedPay { client_secret: string; publishable_key: string; amount_minor: number; currency: string; quoted_minor: number }

let stripeJs: Promise<any> | null = null;
/** Stripe's own script: it must come from js.stripe.com, and is only loaded where it is needed. */
function loadStripe(): Promise<any> {
  stripeJs ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'https://js.stripe.com/v3/';
    el.onload = () => ((window as any).Stripe ? resolve((window as any).Stripe) : reject(new Error('Stripe.js did not start')));
    el.onerror = () => { stripeJs = null; el.remove(); reject(new Error('Stripe.js could not be loaded')); };
    document.head.append(el);
  });
  return stripeJs;
}

const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s);
const CHEVRON = '<svg class="pax-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9.5 6 6 6-6"/></svg>';
const longDate = (iso: string) => dateLabel(iso, { day: 'numeric', month: 'long', year: 'numeric' });
/** The same day six months later, or the last of that month. */
const halfYearAfter = (iso: string) => { const [y, m, d] = iso.split('-').map(Number), last = new Date(Date.UTC(y, m + 6, 0)).getUTCDate(); return new Date(Date.UTC(y, m + 5, Math.min(d, last))).toISOString().slice(0, 10); };

/** What the page says about a problem, first the one that explains most. */
const BORN: [PassengerProblem, string][] = [['born_future', 'co.err.future'], ['priced_age', 'co.err.age'], ['infant_age', 'co.err.infant'], ['child_age', 'co.err.child'], ['adult_age', 'co.err.adult']];

export function initCheckout() {
  track('checkout_started');
  const root = $('[data-checkout]')!;
  const params = new URLSearchParams(location.search);
  const s = params.get('s') || '', o = params.get('o') || '';
  const show = (sel: string, on = true) => { const el = $(sel, root); if (el) el.hidden = !on; };
  const message = (text: string, kind: 'warn' | 'err' | 'ok' = 'warn') => {
    const el = $('[data-message]', root)!;
    el.textContent = text; el.className = `notice ${kind}`; el.hidden = false;
  };
  if (params.get('cancelled')) message(t('co.cancelled'));
  if (!/^[a-z0-9]{4,40}$/i.test(s) || !/^[a-z0-9]{4,60}$/i.test(o)) { show('[data-loading]', false); show('[data-gone]'); return; }

  const form = $<HTMLFormElement>('[data-form]', root)!, list = $('[data-pax-list]', root)!, trip = $('[data-summary]', root)!;
  const errBox = $('[data-error]', root)!, submit = $<HTMLButtonElement>('[data-submit]', root)!;
  let quote: Quote;
  let ages: (number | undefined)[] = [];
  const today = new Date().toISOString().slice(0, 10);

  // ---------------- the trip and its price ----------------

  const setTotal = (price: string) => { for (const el of root.querySelectorAll('[data-total]')) el.textContent = price; };

  const renderQuote = (q: Quote) => {
    quote = q;
    const hotel = q.category === 'hotels', f = q.offer;
    // the page is written for flights; hotel stays swap in their own wording
    if (hotel) for (const el of root.querySelectorAll<HTMLElement>('[data-tc]')) el.textContent = tc(q.category, el.dataset.tc!);
    $('[data-trip]', root)!.innerHTML = tripHtml(f, q.airlines);
    // phones see one line of it first
    const [there, home] = flightsOf(f), short = (d?: string) => (d ? dateLabel(d, { day: 'numeric', month: 'short' }) : '');
    $('[data-peek-title]', root)!.innerHTML = hotel ? `<bdi>${esc(f.hotel_name || '')}</bdi>` : `<bdi>${esc(there.from || '')}</bdi> – <bdi>${esc(there.to || '')}</bdi>`;
    $('[data-peek-dates]', root)!.textContent = (hotel ? [f.check_in, f.check_out] : [there.dep, home?.dep]).map(short).filter(Boolean).join(' – ');
    setTotal(moneyExact(q.sell_minor, q.currency));
    $('[data-charged]', root)!.textContent = t('co.charged', { currency: q.currency });
    if (q.paid_to_supplier) {
      loadStripe().catch(() => { /* tried again when the customer pays */ });
      $('[data-pay-note]', root)!.textContent = t('co.payNote.s');
    }
    const cond = $('[data-conditions]', root)!;
    cond.hidden = !q.conditions.length;
    cond.innerHTML = q.conditions.length ? `<h3>${esc(tc(q.category, 'co.conditions'))}</h3><ul>${q.conditions.map((c) => `<li dir="auto">${esc(c)}</li>`).join('')}</ul>` : '';
    show('[data-test]', q.test_mode);
    show('[data-private]', !hotel);
    if (q.request) {
      $('[data-charged]', root)!.textContent = t('co.charged.q');
      $('[data-pay-note]', root)!.textContent = t('co.payNote.q');
      $('[data-lock]', root)!.hidden = true;
      submit.textContent = t('results.bookNow');
      $('[data-contact-hint]', root)!.textContent = t('co.contactHint.q');
      $('[data-test]', root)!.textContent = t('co.testMode.q');
    }
    const exp = $('[data-expires]', root)!;
    // the team confirms the price of a booking request, so it is not held for the customer
    exp.hidden = !q.expires_at || !!q.request;
    if (q.expires_at) exp.textContent = t('co.expires', { time: new Date(q.expires_at).toLocaleTimeString(document.documentElement.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) });
    const terms = termsHref(q.terms_url);
    if (terms) $<HTMLAnchorElement>('[data-terms-link]', root)!.href = terms;
  };
  $('[data-peek]', root)!.addEventListener('click', (ev) => {
    const b = ev.currentTarget as HTMLElement, open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open));
    trip.toggleAttribute('data-open', open);
  });

  // ---------------- the passengers' cards ----------------

  const card = (i: number) => $(`[data-pax="${i}"]`, list)!;
  const folded = new Set<number>();
  /** cards the person said are finished: here an empty box is an error too */
  const strict = new Set<number | 'contact'>();
  /** boxes that were filled in and left */
  const left = new Set<string>();

  function cardHtml(i: number, countries: string, nationalities: string): string {
    const p = `p${i}`, type = quote.passenger_types[i], guest = type === 'guest', many = quote.passenger_types.length, age = ages[i];
    const titles = ['mr', 'ms', 'mrs', 'miss', ...(guest || type === 'adult' ? ['dr'] : [])].map((v): [string, string] => [v, t(`co.title.${v}`)]);
    const name = (key: 'given' | 'family') => textBox(`${p}-${key}`, t(`co.${key}`), `${LATIN} maxlength="50" autocapitalize="characters" autocomplete="${i ? 'off' : `${key}-name`}"`);
    const kind = listed(t(`co.type.${type}`), age === undefined ? '' : t('co.agePriced', { n: age }));
    const strip = `<span class="pax-who"><b>${esc(t(guest ? 'co.roomN' : 'co.passengerN', { n: i + 1 }))}</b><small>${esc(kind)}</small></span>
      <span class="pax-name"><small data-name-label></small><b data-name dir="ltr"></b></span>${TICK}`;
    const people = `${choiceBox(`${p}-title`, t('co.title.label'), titles, { wide: true })}${name('given')}${name('family')}`;
    if (guest) return `<section class="pax" data-pax="${i}" role="group" aria-labelledby="${p}-h"><h3 class="pax-strip" id="${p}-h">${strip}</h3><div class="pax-body bf-grid">${people}</div></section>`;
    const open = !folded.has(i), last = i === many - 1;
    return `<section class="pax" data-pax="${i}" role="group" aria-labelledby="${p}-h">
      <h3><button class="pax-strip" id="${p}-h" type="button" data-fold aria-expanded="${open}" aria-controls="${p}-b">${strip}${CHEVRON}</button></h3>
      <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4.5 pt-3.5 pb-2.5" data-facts hidden></div>
      <div class="pax-body" id="${p}-b"${open ? '' : ' hidden'}>
        <div class="bf-grid">${people}
          ${dateBox(`${p}-born`, t('co.born'), !i)}
          ${choiceBox(`${p}-gender`, t('co.gender'), [['m', t('co.gender.m')], ['f', t('co.gender.f')]])}
          ${quote.nationality_required ? selectBox(`${p}-nat`, t('co.nationality'), nationalities) : ''}
        </div>
        <div class="pax-tear" aria-hidden="true"></div>
        <h4>${esc(t(quote.documents_required ? 'co.passportH' : 'co.passportOptional'))}</h4>
        <div class="bf-grid">
          ${textBox(`${p}-pp`, t('co.passport'), `${LATIN} maxlength="24" autocapitalize="characters" autocomplete="off"`)}
          ${selectBox(`${p}-ppc`, t('co.passportCountry'), countries)}
          ${dateBox(`${p}-ppe`, t('co.passportExpiry'))}
          ${pictureField(i)}
        </div>
        <button class="btn btn-navy pax-next" type="button" data-next>${esc(t(last ? 'co.nextContact' : 'co.next'))}</button>
      </div>
    </section>`;
  }

  /** Everything the page can tell about a passenger. */
  function lookAt(i: number): Looks {
    const p = `p${i}`, type = quote.passenger_types[i], looks: Looks = new Map();
    const put = (key: string, value: string, wrong: string | null = null, need = true) => { looks.set(`${p}-${key}`, look(value, wrong, need)); };
    const date = (key: string, need: boolean, wrong: string | null) => { const says = dateSays(`${p}-${key}`); put(key, says === null ? '' : 'typed', says || wrong, need); };
    put('title', valueOf(`${p}-title`));
    for (const key of ['given', 'family']) { const name = tidyName(valueOf(`${p}-${key}`)); put(key, name, NAME.test(name) ? null : t('co.err.name')); }
    if (type === 'guest') return looks;
    const number = tidyPassport(valueOf(`${p}-pp`)), anyDoc = !!number || !!valueOf(`${p}-ppc`) || dateSays(`${p}-ppe`) !== null;
    const problems = passengerProblems({ type, born_on: valueOf(`${p}-born`), nationality: valueOf(`${p}-nat`), ...(anyDoc ? { document: { expires_on: valueOf(`${p}-ppe`) } } : {}) }, { ...quote, today }, ages[i]);
    const born = BORN.find(([code]) => problems.includes(code));
    date('born', true, born ? t(born[1], { n: ages[i] ?? '' }) : null);
    put('gender', valueOf(`${p}-gender`));
    if (quote.nationality_required) put('nat', valueOf(`${p}-nat`));
    const need = quote.documents_required || anyDoc;
    put('pp', number, PASSPORT.test(number) ? null : t('co.err.passport'), need);
    put('ppc', valueOf(`${p}-ppc`), null, need);
    date('ppe', need, problems.includes('passport_expired') ? t('co.err.expired') : null);
    return looks;
  }
  const lookAtContact = (): Looks => new Map([['co-email', lookEmail('co-email')], ['co-phone', lookPhone('co-phone')]]);

  /** Good to know next to a passenger's boxes: the age on departure, a passport that ends soon, and what passenger 1 has already. */
  function notes(i: number) {
    const p = `p${i}`;
    if (quote.passenger_types[i] === 'guest') return;
    const born = valueOf(`${p}-born`), ends = valueOf(`${p}-ppe`);
    setNote(`${p}-born`, born && born <= today ? t('co.ageThen', { n: ageOn(born, quote.first_departure) }) : '');
    setNote(`${p}-ppe`, ends > quote.last_departure && ends < halfYearAfter(quote.last_departure) ? t('co.expirySoon') : '');
    if (i) for (const key of ['family', 'nat', 'ppc']) {
      const id = `${p}-${key}`, value = key === 'family' ? tidyName(valueOf('p0-family')) : valueOf(`p0-${key}`);
      const good = !!value && !valueOf(id) && (key !== 'family' || NAME.test(value));
      setNote(id, good ? t('co.use', { value: key === 'family' ? value : chosenText(`p0-${key}`) }) : '', good ? value : undefined);
    }
  }

  /** The strips, folded cards and steps, from what is filled in. */
  function progress() {
    let everyone = true;
    quote.passenger_types.forEach((type, i) => {
      const p = `p${i}`, box = card(i), looks = lookAt(i), ok = fine(looks), folds = folded.has(i);
      everyone &&= ok;
      box.classList.toggle('done', ok);
      const [given, family] = ['given', 'family'].map((k) => tidyName(valueOf(`${p}-${k}`)));
      const name = [family, given].filter(Boolean).join('/'), title = valueOf(`${p}-title`);
      $('[data-name]', box)!.textContent = name && `${name}${title ? ` ${title}` : ''}`.toUpperCase();
      const started = [...looks.values()].some((l) => !l.empty);
      $('[data-name-label]', box)!.textContent = folds && !ok ? t(started ? 'co.notAll' : 'co.notYet') : name ? t(type === 'guest' ? 'co.ticketName.h' : 'co.ticketName') : '';
      if (type === 'guest') return;
      const facts = $('[data-facts]', box)!, shown = folds && ok;
      facts.hidden = !shown;
      if (shown) {
        const rows = [[t('co.born'), longDate(valueOf(`${p}-born`))], [t('co.passport'), tidyPassport(valueOf(`${p}-pp`))], [t('co.passportCountry'), chosenText(`${p}-ppc`)], [t('co.passportExpiry'), longDate(valueOf(`${p}-ppe`))]].filter(([, v]) => v);
        facts.innerHTML = `<dl class="m-0 grid grid-cols-2 gap-x-6 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-8">${rows.map(([k, v]) => `<div><dt class="text-xs text-muted">${esc(k)}</dt><dd class="m-0 font-semibold"><bdi>${esc(v)}</bdi></dd></div>`).join('')}</dl><button class="link-btn ms-auto min-h-10" type="button" data-fold aria-label="${esc(`${t('co.edit')}: ${t('co.passengerN', { n: i + 1 })}`)}">${esc(t('co.edit'))}</button>`;
      }
    });
    $('[data-step="who"]', root)!.classList.toggle('done', everyone);
    $('[data-step="contact"]', root)!.classList.toggle('done', fine(lookAtContact()));
  }

  function fold(i: number, on: boolean) {
    if (on) folded.add(i); else folded.delete(i);
    $(`#p${i}-b`, list)!.hidden = on;
    $(`#p${i}-h`, list)!.setAttribute('aria-expanded', String(!on));
    if (!on) notes(i);
  }
  /** Opens a card and goes to its first box. */
  function openCard(i: number) {
    fold(i, false);
    progress();
    goTo(card(i));
    const first = [...card(i).querySelectorAll<HTMLInputElement>('.pax-body input')];
    (first.find((x) => x.checked) ?? first[0]).focus({ preventScroll: true });
  }

  list.addEventListener('click', (ev) => {
    const el = ev.target as HTMLElement, i = Number(el.closest<HTMLElement>('[data-pax]')?.dataset.pax);
    if (el.closest('[data-next]')) {
      strict.add(i);
      const looks = lookAt(i);
      tell(looks, left, true);
      if (!fine(looks)) { focusFirstError(card(i)); return; }
      fold(i, true);
      const next = quote.passenger_types.findIndex((_, n) => !fine(lookAt(n)));
      if (next >= 0) { openCard(next); return; }
      progress();
      goTo($('[data-step="contact"]', root)!);
      document.getElementById('co-email')!.focus({ preventScroll: true });
    } else if (el.closest('[data-fold]')) {
      if (folded.has(i)) openCard(i); else { fold(i, true); progress(); }
    }
  });

  wire(form, {
    edit(id) {
      left.delete(id);
      setErr(id, null); setOk(id, false);
      const i = /^p(\d+)-/.exec(id)?.[1];
      if (i) notes(Number(i)); else setNote(id, '');
      progress();
    },
    done(id) {
      left.add(id);
      const i = /^p(\d+)-/.exec(id)?.[1];
      const el = document.getElementById(id) as HTMLInputElement;
      if (i) {
        // what is sent is what the person sees
        if (/-(given|family)$/.test(id)) el.value = tidyName(el.value);
        if (/-pp$/.test(id)) el.value = tidyPassport(el.value);
        tell(lookAt(Number(i)), left, strict.has(Number(i)));
        notes(Number(i));
      } else if (id.startsWith('co-')) {
        tell(lookAtContact(), left, strict.has('contact'));
        if (id === 'co-email') noteEmail(id); else notePhone(id);
      }
      progress();
    },
  });

  const renderForm = (q: Quote) => {
    ages = pricedAges(q.passenger_types, q.childAges, q.infantAges);
    // one passenger at a time; the short cards of hotel guests are all open
    q.passenger_types.forEach((type, i) => { if (i && type !== 'guest') folded.add(i); });
    const countries = countryOptions(), nationalities = q.nationality_required ? countryOptions(q.nationalities) : '';
    list.setAttribute('style', airlineColours(q.airlines, q.offer.airline));
    list.innerHTML = q.passenger_types.map((_, i) => cardHtml(i, countries, nationalities)).join('');
    $('[data-contact]', root)!.innerHTML = textBox('co-email', t('co.email'), EMAIL_BOX) + phoneBox('co-phone', t('co.phone'));
    show('[data-form]');
    progress();
  };

  // the page asked for the quote before its scripts were there (AskEarly.astro)
  const early = (window as { glEarly?: Promise<Response> }).glEarly;
  getJson<{ quote: Quote }>(`/checkout/quote?s=${encodeURIComponent(s)}&o=${encodeURIComponent(o)}`, undefined, early ? () => early : undefined)
    .then(({ quote: q }) => {
      show('[data-loading]', false);
      renderQuote(q);
      renderForm(q);
      show('[data-summary]');
      if (q.price_changed) message(tc(q.category, 'co.priceChanged', { price: moneyExact(q.sell_minor, q.currency) }));
    })
    .catch((e: any) => {
      show('[data-loading]', false);
      if (e.status === 503) { message(t('co.unavailable'), 'err'); return; }
      show('[data-gone]');
    });

  /** The booking as the server wants it. */
  function booking() {
    const passengers = quote.passenger_types.map((type, i) => {
      const v = (key: string) => valueOf(`p${i}-${key}`);
      const who = { type, title: v('title'), given_name: tidyName(v('given')), family_name: tidyName(v('family')) };
      if (type === 'guest') return who;
      const number = tidyPassport(v('pp')), nationality = v('nat');
      return { ...who, gender: v('gender'), born_on: v('born'), ...(nationality ? { nationality } : {}), ...(number ? { document: { type: 'passport', number, issuing_country: v('ppc'), expires_on: v('ppe') } } : {}) };
    });
    return { s, o, expected: { amount_minor: quote.sell_minor, currency: quote.currency }, passengers, contact: { email: valueOf('co-email'), phone: phoneOf('co-phone').full }, accept_terms: true, locale: document.documentElement.lang === 'ar' ? 'ar' : 'en' };
  }

  /** Checks everything, and opens the first card with something to correct; its button then leads to the next one. */
  function allFine(): boolean {
    let ok = true;
    quote.passenger_types.forEach((type, i) => {
      const looks = lookAt(i);
      strict.add(i);
      tell(looks, left, true);
      if (fine(looks)) return;
      if (ok && type !== 'guest') fold(i, false);
      ok = false;
    });
    const contact = lookAtContact();
    strict.add('contact');
    tell(contact, left, true);
    progress();
    return ok && fine(contact);
  }

  // ---------------- booking and paying ----------------

  /** The card form, in place of the traveller form. The booking is made once Stripe has the payment. */
  async function payHere(pay: HostedPay, ref: string, token: string) {
    const Stripe = await loadStripe();
    const ar = document.documentElement.lang === 'ar';
    const stripe = Stripe(pay.publishable_key, { locale: ar ? 'ar' : 'en-GB' });
    const elements = stripe.elements({ clientSecret: pay.client_secret, appearance: { theme: document.documentElement.dataset.theme === 'dark' ? 'night' : 'stripe', variables: { borderRadius: '10px' } } });
    const price = moneyExact(pay.amount_minor, pay.currency);
    setTotal(price);
    if (pay.amount_minor !== pay.quoted_minor) message(t('co.payTotal.s', { price })); // the supplier's payment fee
    form.hidden = true;
    show('[data-hosted]');
    const box = $<HTMLFormElement>('[data-hosted]', root)!;
    elements.create('payment').mount($('[data-card]', box)!);
    const button = $<HTMLButtonElement>('button', box)!, bad = $('[data-card-error]', box)!;
    button.textContent = t('co.payNow', { price });
    goTo(box);
    const done = `${localeHref('/booking/')}?ref=${encodeURIComponent(ref)}&paid=1`;
    box.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      bad.hidden = true;
      button.disabled = true;
      const { error, paymentIntent } = await stripe.confirmPayment({ elements, redirect: 'if_required', confirmParams: { return_url: location.origin + done } })
        .catch(() => ({ error: { message: t('co.error') } }));
      if (error || !['succeeded', 'requires_capture', 'processing'].includes(paymentIntent?.status)) {
        bad.textContent = error?.message || t('co.error'); bad.hidden = false;
        button.disabled = false;
        return;
      }
      button.textContent = t('co.booking.s');
      // the booking page shows the progress (and repeats this call if it got lost)
      await Promise.race([completeBooking(ref, token).catch(() => null), new Promise((r) => setTimeout(r, 2500))]);
      location.assign(done);
    });
  }
  const pictures = passportPictures(form);
  /** The booking is saved: its passport pictures go to the team before the customer moves on. */
  async function sendPictures(ref: string, token: string) {
    if (!pictures.count()) return;
    submit.textContent = t('co.pictureSending');
    let left = await pictures.send(ref, token);
    const box = $('[data-pic-failed]', root)!;
    while (left) {
      form.hidden = true; box.hidden = false;
      $('p', box)!.textContent = t('co.pictureFailed', { ref, n: left });
      box.scrollIntoView({ block: 'center' });
      const [again, skip] = box.querySelectorAll<HTMLButtonElement>('button');
      again.disabled = skip.disabled = false;
      const retry = await new Promise<boolean>((r) => { again.onclick = () => r(true); skip.onclick = () => r(false); });
      if (!retry) break;
      again.disabled = skip.disabled = true;
      left = await pictures.send(ref, token);
    }
    box.hidden = true;
  }
  /** Why the booking was not made, in the page's language: the server's own sentences are in English. */
  const refusal = (status: number, j: any) => j.code === 'human_check' ? t('human.failed')
    : ![400, 422, 429, 503].includes(status) || !j.error ? t('co.error')
    : document.documentElement.lang === 'ar' ? t(status === 503 && j.code !== 'processing' ? 'co.unavailable' : 'co.error')
    : j.problems?.map((x: string) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(' ') || j.error;
  const attempt = checkoutHeaders();
  const human = guard(form, 'booking', errBox);
  let label = '';
  const ready = () => { submit.disabled = false; submit.textContent = label; };
  // back from the payment page with the browser's button: this page is shown as it was left
  addEventListener('pageshow', (ev) => { if (ev.persisted && submit.disabled) ready(); });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (submit.disabled) return;
    errBox.hidden = true;
    const terms = form.querySelector<HTMLInputElement>('[name="accept_terms"]')!;
    const ok = allFine();
    if (!ok || !terms.checked) {
      errBox.textContent = !ok ? t('co.fix') : tc(quote.category, 'co.terms');
      errBox.hidden = false;
      if (ok || !focusFirstError(form)) terms.focus();
      return;
    }
    submit.disabled = true;
    label = submit.textContent!;
    submit.textContent = t(quote.request ? 'co.saving' : 'co.paying');
    try {
      const payload = JSON.stringify(booking());
      track('booking_submitted');
      const r = await human.send(api('/checkout/book'), { method: 'POST', headers: attempt(payload), body: payload });
      const j = await r.json().catch(() => ({}));
      track(r.ok && j.ref ? 'booking_accepted' : 'booking_failed');
      if (r.ok && j.pay && j.ref && j.token) {
        rememberBooking(j.ref, j.token);
        await sendPictures(j.ref, j.token);
        await payHere(j.pay, j.ref, j.token);
        return;
      }
      if (r.ok && (j.url || j.request) && j.ref && j.token) {
        rememberBooking(j.ref, j.token);
        await sendPictures(j.ref, j.token);
        location.assign(j.url || `${localeHref('/booking/')}?ref=${encodeURIComponent(j.ref)}`);
        return;
      }
      if (r.status === 409 && j.code === 'price_changed' && j.quote) {
        renderQuote(j.quote);
        message(tc(j.quote.category, 'co.priceChanged', { price: moneyExact(j.quote.sell_minor, j.quote.currency) }));
        goTo($('[data-message]', root)!, 'center');
      } else if (r.status === 409 || r.status === 404) {
        show('[data-gone]'); form.hidden = $('[data-message]', root)!.hidden = true;
      } else {
        errBox.textContent = refusal(r.status, j);
        errBox.hidden = false;
      }
    } catch {
      errBox.textContent = t('co.error'); errBox.hidden = false;
    }
    ready();
  });
}
