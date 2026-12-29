/** What the dashboard, the bookings and the sales pages share: amounts, dates, the state of a booking, the filters above a list. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { BASE } from './api';
import type { Counts, Mode } from './mode';
import { Badge, fmtDate } from './ui';

export const money = (minor: number | null | undefined, currency: string) =>
  minor == null ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2 }).format(minor / 100);

export const today = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

/** 2027-02-10 as "Wed 10 Feb 2027" */
export function dayName(d: string): string {
  const t = new Date(d + 'T00:00:00Z');
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', '');
}
/** A time as it stands on the ticket: local at the airport, so it is never moved to another time zone. */
export const ticketTime = (s?: string) => { const [d, t] = (s ?? '').split('T'); return d ? dayName(d) + (t ? `, ${t.slice(0, 5)}` : '') : '—'; };

export const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' | 'info' }> = {
  requested: { label: 'Booking request', tone: 'warn' },
  awaiting_payment: { label: 'Awaiting payment', tone: 'muted' },
  authorized: { label: 'Card authorised', tone: 'info' },
  booking: { label: 'Booking', tone: 'info' },
  confirmed: { label: 'Confirmed', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'warn' },
  needs_attention: { label: 'Needs attention', tone: 'bad' },
};
export const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS[s]?.tone ?? 'muted'}>{STATUS[s]?.label ?? s}</Badge>;

/** A request is saved as "awaiting payment", with the team as the one who takes it. */
export const statusOf = (b: { status: string; pay_mode: string }) => (b.status === 'awaiting_payment' && b.pay_mode === 'team' ? 'requested' : b.status);

// ---------------- above a list ----------------

export function ModeSwitch({ mode, set, n }: { mode?: Mode; set: (m: Mode) => void; n?: Counts }) {
  if (import.meta.env.PUBLIC_TRYPORA_PREVIEW === '1') return null;
  return (
    <div class="switch" role="group" aria-label="Which bookings to show">
      {([['live', 'Live', 'Real bookings only'], ['test', 'Test', 'Made with test keys: no real money']] as const).map(([m, label, title]) => (
        <button type="button" title={title} class={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => set(m)}>{label}{n ? <span class="cnt">{n[m]}</span> : null}</button>
      ))}
    </div>
  );
}

/** Said once under the title, so nobody takes test sales for real ones. */
export const TestNote = ({ mode }: { mode?: Mode }) => (mode === 'test' && import.meta.env.PUBLIC_TRYPORA_PREVIEW !== '1' ? <p class="mt-0 mb-4 text-sm"><Badge tone="warn">Test</Badge> <span class="text-muted">Made with test keys: no real money.</span></p> : null);

/** The same figures as a PDF to send or print, or as a CSV for a spreadsheet. */
export function Downloads({ path, query, csv }: { path: string; query: string; csv?: boolean }) {
  if (import.meta.env.PUBLIC_TRYPORA_PREVIEW === '1') return null;
  return (
    <div class="row wrap">
      <a class="b" href={`${BASE}${path}?format=pdf&${query}`}>Download PDF</a>
      {csv && <a class="b" href={`${BASE}${path}?format=csv&${query}`}>Download CSV</a>}
    </div>
  );
}

/** The period of a list: one of the usual ones, or two dates. */
export function Range({ from, to, setFrom, setTo, children }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; children?: ComponentChildren }) {
  const starts: [key: string, label: string, from: string][] = [['7', 'Last 7 days', daysAgo(6)], ['30', 'Last 30 days', daysAgo(29)], ['90', 'Last 90 days', daysAgo(89)], ['month', 'This month', today().slice(0, 8) + '01'], ['year', 'This year', today().slice(0, 5) + '01-01']];
  const [key, setKey] = useState(() => (to === today() && starts.find((s) => s[2] === from)?.[0]) || 'own');
  const pick = (k: string) => { setKey(k); const s = starts.find((x) => x[0] === k); if (s) { setFrom(s[2]); setTo(today()); } };
  return (
    <div class="filters-row">
      <label>Period <select value={key} onChange={(e) => pick((e.target as HTMLSelectElement).value)}>{starts.map(([k, l]) => <option value={k}>{l}</option>)}<option value="own">Choose dates…</option></select></label>
      {key === 'own' && <>
        <label>From <input type="date" value={from} max={to} onChange={(e) => setFrom((e.target as HTMLInputElement).value)} /></label>
        <label>To <input type="date" value={to} min={from} max={today()} onChange={(e) => setTo((e.target as HTMLInputElement).value)} /></label>
      </>}
      {children}
    </div>
  );
}

/** Fill the gaps so every day in the range has a bar (0 on days without sales). */
export function fillDays(from: string, to: string, rows: { day: string; value: number }[]) {
  const m = new Map(rows.map((r) => [r.day, r.value]));
  const out: { day: string; value: number }[] = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z') && out.length < 400; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    out.push({ day: d, value: m.get(d) ?? 0 });
  }
  return out;
}

// ---------------- money alerts (chargebacks, failed refunds) ----------------

const DISPUTE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  needs_response: { label: 'Reply needed', tone: 'bad' }, warning_needs_response: { label: 'Bank enquiry: reply needed', tone: 'bad' }, appeal_needs_response: { label: 'Appeal: reply needed', tone: 'bad' },
  under_review: { label: 'Bank is deciding', tone: 'warn' }, warning_under_review: { label: 'Bank is deciding', tone: 'warn' }, appeal_under_review: { label: 'Bank is deciding', tone: 'warn' },
  won: { label: 'Won', tone: 'ok' }, lost: { label: 'Lost', tone: 'bad' }, warning_closed: { label: 'Closed, no chargeback', tone: 'ok' }, prevented: { label: 'Prevented', tone: 'ok' },
};
export const disputeLabel = (s: string) => DISPUTE[s] ?? { label: s.replace(/_/g, ' '), tone: 'warn' as const };
export const stripeLink = (d: any) => `https://dashboard.stripe.com/${d.live ? '' : 'test/'}${d.payment_intent ? `payments/${d.payment_intent}` : 'disputes'}`;

export function DisputeLine({ d }: { d: any }) {
  const late = d.due_by && d.due_by < Date.now();
  return (
    <>
      The customer's bank is disputing <strong>{money(d.amount_minor, d.currency)}</strong> ({d.reason.replace(/_/g, ' ')}).{' '}
      {d.due_by ? <strong>{late ? `The deadline passed on ${fmtDate(d.due_by)}.` : `Reply before ${fmtDate(d.due_by)}.`}</strong> : 'Reply as soon as you can.'}{' '}
      <a href={stripeLink(d)} target="_blank" rel="noopener">Send your evidence in Stripe</a>
    </>
  );
}

export function MoneyAlerts({ alerts }: { alerts?: { disputes: any[]; refunds: any[] } }) {
  if (!alerts || (!alerts.disputes.length && !alerts.refunds.length)) return null;
  return (
    <div class="err" role="alert" style="margin-bottom:1rem">
      <strong>Needs you now</strong>
      <ul style="margin:.4rem 0 0;padding-inline-start:1.2rem">
        {alerts.disputes.map((d) => <li>{d.booking_id ? <a class="mono" href={`#/bookings/${d.booking_id}`}>{d.ref}</a> : 'A Stripe payment that is not a booking here'}: <DisputeLine d={d} /></li>)}
        {alerts.refunds.map((r) => <li><a class="mono" href={`#/bookings/${r.booking_id}`}>{r.ref}</a>: a refund of <strong>{money(r.amount_minor, r.currency)}</strong> failed, so the customer has not received it.</li>)}
      </ul>
    </div>
  );
}
