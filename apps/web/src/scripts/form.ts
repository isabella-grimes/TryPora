/**
 * The boxes of the booking forms (checkout.ts, tour.ts) and how they behave. What people type is put right where there
 * is only one way to read it: Arabic digits, spaces, a phone number with or without its country code. A box is checked
 * when it is left, not while typing. Nothing that is typed is kept in the browser.
 *
 * Every box has an id, and valueOf(id) reads it: the value of an input or select, the chosen one of a group, or, for a
 * date, the hidden input (YYYY-MM-DD) that follows its day, month and year.
 */
import { PHONE } from '@gracelink/core/passenger';
import { dialOf, homeCountry, latinDigits, PHONE_PLANS, readPhone, type Phone } from '../lib/phone';
import { esc, locale, t } from './common';

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const TICK = '<svg class="f-ok" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

/** Attributes for a box whose content must stay as typed. */
export const LATIN = 'dir="ltr" spellcheck="false" autocorrect="off"';
export const EMAIL_BOX = `type="email" inputmode="email" autocomplete="email" maxlength="200" autocapitalize="off" ${LATIN}`;

// ---------------- building ----------------

export interface Extra { /** good to know, below the box */ note?: string; /** the note is in English on every page */ english?: boolean; /** the full width of the form */ wide?: boolean; /** for the box as a whole */ attrs?: string }

/** Any control with its label above and its message below. `group`: more than one input, named by the label together. */
export const box = (id: string, label: string, input: string, group = false, { note = '', english, wide, attrs = '' }: Extra = {}) => `<div class="f${wide ? ' f-wide' : ''}" data-field="${id}" ${attrs}>
  <div class="f-h">${group ? `<span class="f-l" id="${id}-l">` : `<label class="f-l" for="${id}">`}${esc(label)}${group ? '</span>' : '</label>'}${TICK}</div>
  ${input}
  <div class="f-m" aria-live="polite"><small class="f-note" id="${id}-note"${english ? ' lang="en" dir="auto"' : ''}>${esc(note)}</small><small class="f-err" id="${id}-err" hidden></small></div>
</div>`;
/** Ties an input to its message. */
export const about = (id: string) => `aria-describedby="${id}-note ${id}-err"`;

export const textBox = (id: string, label: string, attrs = '', extra?: Extra) => box(id, label, `<input class="f-i" id="${id}" enterkeyhint="next" ${about(id)} ${attrs}>`, false, extra);

export const selectBox = (id: string, label: string, options: string, attrs = '', extra?: Extra) => box(id, label, `<select class="f-i" id="${id}" ${about(id)} ${attrs}>${options}</select>`, false, extra);

/** One of a few, all in sight. */
export const choiceBox = (id: string, label: string, options: [value: string, text: string][], extra?: Extra) => box(id, label,
  `<div class="pick" id="${id}" role="radiogroup" aria-labelledby="${id}-l" ${about(id)}>${options.map(([v, text]) => `<label><input type="radio" name="${id}" value="${esc(v)}"><span>${esc(text)}</span></label>`).join('')}</div>`, true, extra);

/** Day, month and year. The month has its name, so 3/4 is never mixed up with 4/3. */
export function dateBox(id: string, label: string, birthday = false, value = '', extra?: Extra) {
  const [y = '', m = '', d = ''] = value.split('-');
  const name = new Intl.DateTimeFormat(locale() === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { month: 'long', timeZone: 'UTC' });
  const months = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}"${Number(m) === i + 1 ? ' selected' : ''}>${esc(name.format(Date.UTC(2024, i, 15)))}</option>`).join('');
  const part = (key: 'd' | 'y', text: string, size: number, v: string) => `<input class="f-i" id="${id}-${key}" data-part inputmode="numeric" enterkeyhint="next" maxlength="${size}" placeholder="${esc(text)}" aria-label="${esc(text)}" autocomplete="${birthday ? `bday-${key === 'd' ? 'day' : 'year'}` : 'off'}" value="${esc(v)}">`;
  return box(id, label, `<input type="hidden" id="${id}" value="${esc(value)}"><div class="f-date" role="group" aria-labelledby="${id}-l" ${about(id)}>
    ${part('d', t('co.day'), 2, d && String(Number(d)))}
    <select class="f-i" id="${id}-m" data-part aria-label="${esc(t('co.month'))}" autocomplete="${birthday ? 'bday-month' : 'off'}"><option value="">${esc(t('co.month'))}</option>${months}</select>
    ${part('y', t('co.year'), 4, y)}</div>`, true, extra);
}

const regionName = () => { try { return new Intl.DisplayNames([locale()], { type: 'region' }); } catch { return null; } };
let home = '';
/** The country the visitor most likely is in. */
export const visitorCountry = () => (home ||= homeCountry());

// ISO 3166-1 alpha-2 (plus XK, used on Kosovo passports): countries that issue passports, or a card's address
const COUNTRIES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ '
  + 'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GG GH GI GL GM GN GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ '
  + 'OM PA PE PF PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ '
  + 'UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE ZA ZM ZW').split(' ');
const byName = <T extends { name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name, locale()));

/** Countries as <option>s, by name in the language of the page. The visitor's own is offered first as well. */
export function countryOptions(only?: string[]): string {
  const names = regionName(), own = visitorCountry();
  const list = byName(COUNTRIES.filter((c) => !only?.length || only.includes(c)).map((c) => ({ c, name: names?.of(c) || c })));
  const option = (x: { c: string; name: string }) => `<option value="${x.c}">${esc(x.name)}</option>`;
  const first = list.length > 12 && list.find((x) => x.c === own);
  return `<option value="">${esc(t('co.pickCountry'))}</option>${first ? `${option(first)}<option disabled>──────</option>` : ''}${list.map(option).join('')}`;
}

export function phoneBox(id: string, label: string, extra?: Extra) {
  const names = regionName(), own = visitorCountry();
  const options = byName(PHONE_PLANS.map((p) => ({ ...p, name: names?.of(p.country) || p.country }))).map((p) => `<option value="${p.country}"${p.country === own ? ' selected' : ''}>${esc(p.name)} \u2066+${p.dial}\u2069</option>`).join('');
  return box(id, label, `<div class="f-tel" dir="ltr"><span class="f-dial"><b data-dial>+${dialOf(own)}</b><select id="${id}-c" aria-label="${esc(t('co.dial'))}" autocomplete="off">${options}</select></span>
    <input class="f-i" id="${id}" type="tel" inputmode="tel" autocomplete="tel" maxlength="26" enterkeyhint="done" ${about(id)}></div>`, false, extra);
}

// ---------------- reading ----------------

export function valueOf(id: string): string {
  const el = document.getElementById(id);
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return el.value.trim();
  return el?.querySelector<HTMLInputElement>('input:checked')?.value ?? '';
}
const select = (id: string) => document.getElementById(id) as HTMLSelectElement | null;
export const chosenText = (id: string) => { const s = select(id); return s?.value ? s.selectedOptions[0].text : ''; };

export type DateState = 'empty' | 'part' | 'none' | 'ok';
/** 'none': a day that does not exist, such as 31 February. */
export function joinDate(day: string, month: string, year: string): { iso: string; state: DateState } {
  if (!day && !month && !year) return { iso: '', state: 'empty' };
  if (!day || !month || !/^\d{4}$/.test(year)) return { iso: '', state: 'part' };
  const d = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real = Number(year) >= 1900 && d.getUTCDate() === Number(day) && d.getUTCMonth() === Number(month) - 1;
  return real ? { iso: d.toISOString().slice(0, 10), state: 'ok' } : { iso: '', state: 'none' };
}
const dateParts = (id: string) => joinDate(valueOf(`${id}-d`), valueOf(`${id}-m`), valueOf(`${id}-y`));
/** What is wrong with a date box, as a text; '' when it holds a date, null when it is empty. */
export function dateSays(id: string): string | null {
  const { state } = dateParts(id);
  return state === 'empty' ? null : state === 'part' ? t('co.err.date') : state === 'none' ? t('co.err.noDate') : '';
}

export const phoneOf = (id: string): Phone => readPhone(valueOf(id), valueOf(`${id}-c`));

/** A name with the plain apostrophe and hyphen of the passport (phones type curly ones) and single spaces. */
export const tidyName = (s: string) => s.replace(/[\u2018\u2019\u02bc\u0060\u00b4]/g, "'").replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim();
export const tidyPassport = (s: string) => latinDigits(s).toUpperCase().replace(/[\s-]+/g, '');

const MAIL = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com', 'googlemail.com', 'hotmail.co.uk', 'yahoo.co.uk'];
const ALSO_REAL = ['mail.com', 'email.com', 'ymail.com', 'live.co.uk', 'live.ca', 'yahoo.ca', 'yahoo.co.in', 'yahoo.in', 'yahoo.fr', 'hotmail.fr', 'gmx.com', 'me.com', 'mac.com', 'aol.com', 'outlook.sa', 'outlook.fr'];
/** Letters added, left out, changed or swapped. */
function slips(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
/** adam@gmial.com → adam@gmail.com; '' when nothing looks mistyped. */
export function likelyEmail(email: string): string {
  const [who, at] = email.toLowerCase().split('@');
  if (!who || !at || MAIL.includes(at) || ALSO_REAL.includes(at)) return '';
  const best = MAIL.map((m) => ({ m, n: slips(at, m) })).sort((a, b) => a.n - b.n)[0];
  return best.n <= (best.m.length > 9 ? 2 : 1) ? `${email.slice(0, who.length)}@${best.m}` : '';
}

// ---------------- judging ----------------

/** One box: what is wrong with it (null: nothing), and whether anything is in it. */
export interface Look { says: string | null; empty: boolean }
export type Looks = Map<string, Look>;
export const look = (value: string, wrong: string | null = null, need = true): Look => (value ? { says: wrong, empty: false } : { says: need ? t('co.err.required') : null, empty: true });
export const fine = (looks: Looks) => [...looks.values()].every((l) => !l.says);

export const lookEmail = (id: string) => look(valueOf(id), EMAIL.test(valueOf(id)) ? null : t('co.err.email'));
export const lookPhone = (id: string) => look(valueOf(id), PHONE.test(phoneOf(id).full) ? null : t('co.err.phone'));
/** Once an email address or a phone number is typed: what looks mistyped, although it may be right. */
export function noteEmail(id: string) { const better = likelyEmail(valueOf(id)); setNote(id, better && t('co.didYouMean', { email: better }), better || undefined); }
export function notePhone(id: string) { const p = phoneOf(id); setNote(id, PHONE.test(p.full) && !p.usual ? t('co.phoneLength') : ''); }

/** Shows what is wrong: in boxes that were filled in and left, or (`all`) everywhere, also in empty ones. */
export function tell(looks: Looks, left: Set<string>, all: boolean) {
  for (const [id, { says, empty }] of looks) { setErr(id, says && (all || (!empty && left.has(id))) ? says : null); setOk(id, !says && !empty); }
}

// ---------------- showing ----------------

const boxOf = (id: string) => document.querySelector<HTMLElement>(`[data-field="${id}"]`);

export function setErr(id: string, says: string | null) {
  const box = boxOf(id), el = document.getElementById(`${id}-err`);
  if (!box || !el) return;
  el.hidden = !says; el.textContent = says || '';
  box.classList.toggle('bad', !!says);
  if (says) box.classList.remove('ok');
  for (const x of box.querySelectorAll('[role="radiogroup"], select, input:not([type="hidden"], [type="radio"])')) if (says) x.setAttribute('aria-invalid', 'true'); else x.removeAttribute('aria-invalid');
}
export const setOk = (id: string, ok: boolean) => boxOf(id)?.classList.toggle('ok', ok);
/** A note, or a button that fills the box in. Written only when it changes: screen readers read it out. */
export function setNote(id: string, text: string, fill?: string) {
  const el = document.getElementById(`${id}-note`);
  if (!el || (el.textContent === text && el.dataset.fill === fill)) return;
  if (fill === undefined) { delete el.dataset.fill; el.textContent = text; return; }
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'f-use'; b.dataset.use = id; b.textContent = text;
  el.dataset.fill = fill;
  el.replaceChildren(b);
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const goTo = (el: Element, block: ScrollLogicalPosition = 'start') => el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block });

/** Takes the person to the first box that needs a look. */
export function focusFirstError(root: ParentNode): boolean {
  const box = root.querySelector<HTMLElement>('.f.bad');
  if (!box) return false;
  const all = [...box.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input:not([type="hidden"]), select')];
  const el = box.querySelector('[data-part]') ? all.find((x) => !x.value) ?? all[0] : box.querySelector('.f-tel') ? all[all.length - 1] : all[0];
  goTo(box, 'center');
  el?.focus({ preventScroll: true });
  return true;
}

// ---------------- behaviour ----------------

export interface Hooks {
  /** something in this box is changing: no judgement yet */
  edit(id: string): void;
  /** the person is done with this box: it was left, or one of its choices was taken */
  done(id: string): void;
}

const typing = 'input:not([type="hidden"], [type="file"], [type="checkbox"], :disabled), select:not(:disabled), button[data-next]';

export function wire(form: HTMLFormElement, hooks: Hooks) {
  const idOf = (el: EventTarget | null) => (el as Element | null)?.closest?.<HTMLElement>('[data-field]')?.dataset.field;
  const isPart = (el: Element) => el.hasAttribute('data-part');
  // "Please check the highlighted fields" above the button goes with the last of them, the reminder of the terms with their tick
  const line = form.querySelector<HTMLElement>('[data-error]');
  const calm = () => { if (line?.textContent === t('co.fix') && !form.querySelector('.bad')) line.hidden = true; };
  const on: Hooks = { edit(id) { hooks.edit(id); calm(); }, done(id) { hooks.done(id); calm(); } };

  // An error appears below its box and moves what follows. While a button is being pressed that has to wait, or the
  // button would move away from under the finger and never get its click.
  let pressed = false;
  const left = new Set<string>();
  const settle = () => {
    if (pressed) return;
    for (const id of left) { left.delete(id); if (!boxOf(id)?.contains(document.activeElement)) on.done(id); } // still inside: only the window was left
  };
  addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { pressed = false; if (left.size) setTimeout(settle); }, true);

  const tidyPhone = (id: string) => {
    const input = document.getElementById(id) as HTMLInputElement, country = select(`${id}-c`)!, p = readPhone(input.value, country.value);
    if (p.full) { input.value = p.national; country.value = p.country; }
    boxOf(id)!.querySelector('[data-dial]')!.textContent = `+${dialOf(country.value)}`;
  };
  const isPhone = (id: string) => !!boxOf(id)?.querySelector('.f-tel');

  form.addEventListener('input', (ev) => {
    const el = ev.target as HTMLInputElement, id = idOf(el);
    if (!id) return;
    if (isPart(el)) {
      if (el.inputMode === 'numeric') { const digits = latinDigits(el.value).replace(/\D/g, ''); if (digits !== el.value) el.value = digits; }
      (document.getElementById(id) as HTMLInputElement).value = dateParts(id).iso;
    }
    on.edit(id);
  });
  // choices and lists; also boxes that the browser fills in by itself, which are never "left"
  form.addEventListener('change', (ev) => {
    const el = ev.target as HTMLInputElement, id = idOf(el);
    if (el.name === 'accept_terms' && el.checked && line && line.textContent !== t('co.fix')) line.hidden = true;
    if (!id) return;
    if (isPhone(id)) tidyPhone(id);
    if (!isPart(el) && (el.type === 'radio' || el.tagName === 'SELECT')) on.done(id);
    else { left.add(id); setTimeout(settle); }
  });
  form.addEventListener('focusout', (ev) => {
    const id = idOf(ev.target);
    if (!id || boxOf(id)?.contains(ev.relatedTarget as Node | null)) return;
    left.add(id);
    setTimeout(settle);
  });
  form.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>('[data-use]');
    if (!b) return;
    const id = b.dataset.use!, el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
    el.value = b.parentElement!.dataset.fill!;
    on.edit(id); on.done(id);
    el.focus();
  });
  // Enter (Next on a phone's keyboard) goes on to the next box; only after the last one it sends the form
  form.addEventListener('keydown', (ev) => {
    const el = ev.target as HTMLInputElement;
    if (ev.key !== 'Enter' || ev.isComposing || el.tagName !== 'INPUT' || el.type === 'checkbox' || el.type === 'file') return;
    const all = [...form.querySelectorAll<HTMLInputElement>(typing)].filter((x) => x.checkVisibility?.() ?? x.offsetParent);
    const next = all.slice(all.indexOf(el) + 1).find((x) => x.type !== 'radio' || x.name !== el.name);
    if (!next) return;
    ev.preventDefault();
    ((next.type === 'radio' && all.find((x) => x.name === next.name && x.checked)) || next).focus();
  });
}
