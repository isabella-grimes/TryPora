/** What the emails about a booking say, in the language the customer booked in. How they are sent: mail.ts. */
import { fromMinor } from '@gracelink/core';
import type { BookingRow } from './booking';
import type { Letter } from './mail';

export type BookingMailKind = 'requested' | 'confirmed' | 'failed' | 'pending';

export const notCharged = (b: Pick<BookingRow, 'pay_mode'>) => (b.pay_mode === 'supplier' ? 'If your bank shows a hold for this payment, it is released automatically within a few days.' : 'Your card was not charged.');

/** Why a tour was not booked, unless that is about GraceLink's own set-up. Viator does not allow its name on partner pages. */
export const publicReason = (b: Pick<BookingRow, 'error'>) => (b.error && !/viator|admin|staff/i.test(b.error) ? b.error : '');

export interface BookingMailInput {
  site: string;
  invoice?: string;
  /** the chat with the team, with the reference filled in (requests) */
  whatsapp?: string;
  /** the papers that come with the email */
  papers?: { confirmation: boolean; invoice: boolean };
}

export function bookingLetter(b: BookingRow, kind: BookingMailKind, x: BookingMailInput): Letter & { subject: string } {
  const total = `${fromMinor(b.sell_minor, b.currency)} ${b.currency}`;
  const l = b.locale === 'ar' ? arabic(b, kind, total, x) : english(b, kind, total, x);
  return { ...l, lines: l.lines.filter(Boolean), after: l.after?.filter(Boolean) };
}

function english(b: BookingRow, kind: BookingMailKind, total: string, x: BookingMailInput): Letter & { subject: string } {
  const hotel = b.category === 'hotels', tour = b.category === 'tours';
  const link = `${x.site}/booking/?ref=${b.ref}`;
  const see = `View your booking: ${link} (use the email address you booked with).`;
  const test = b.test_mode ? 'This is a test booking: nothing real was booked.' : '';
  const help = 'If you need help, reply to this email or contact us on WhatsApp.';
  if (kind === 'requested') return {
    subject: `We have your booking request ${b.ref}`, locale: 'en',
    lines: [`We have saved your booking request: ${b.summary}.`, `Your reference: ${b.ref}. Price: ${total}.`, 'Nothing is booked or paid yet. Our team checks the price, agrees the payment with you and then makes the booking.', x.whatsapp ? 'If you have not sent it to us on WhatsApp yet, you can do that here:' : ''],
    ...(x.whatsapp ? { button: { label: 'Send booking on WhatsApp', url: x.whatsapp } } : {}),
    after: [`View your request: ${link} (use the email address you booked with).`, test],
  };
  if (kind === 'pending') return { subject: `Your booking ${b.ref} is waiting for confirmation`, locale: 'en', lines: [
    `We sent your booking to the tour operator: ${b.summary}.`, 'It still has to be confirmed. That usually takes a few hours and can take up to 72 hours. Please do not book again in the meantime.',
    `Your card is charged ${total} only when the tour is confirmed.`, see, test,
  ] };
  if (kind === 'failed') return { subject: `Your booking ${b.ref} could not be completed`, locale: 'en', lines: tour
    ? [`We could not complete your booking ${b.summary}.`, publicReason(b) ? `Reason: ${publicReason(b)}` : '', notCharged(b), help, test]
    : [`We could not complete your booking ${b.summary}.`, b.pay_mode === 'supplier' ? notCharged(b) : b.pay_mode === 'team' ? '' : 'Your card was not charged; the hold on your card has been released.', b.error ? `Reason: ${b.error}` : '', help, test] };
  const papers = x.papers?.confirmation ? `Your ${x.papers.invoice ? 'confirmation and invoice are' : 'confirmation is'} attached as PDF.` : '';
  return { subject: `Your booking ${b.ref} is confirmed`, locale: 'en', lines: tour
    ? [`Your tour is booked: ${b.summary}.`, `Booking reference: ${b.supplier_ref || b.ref}.`, `Total paid: ${total} (the card payment was taken by our tour partner, which sells this tour).`, 'Your ticket comes in a separate email from the tour partner. The tour operator may contact you about your booking.', see, test]
    : [`Your ${hotel ? 'hotel' : 'flight'} is booked: ${b.summary}.`, `${hotel ? 'Hotel confirmation number' : 'Airline booking reference'}: ${b.supplier_ref || 'see your booking page'}.`, `Total paid: ${total}${b.pay_mode === 'supplier' ? ' (the card payment was taken by our booking partner LiteAPI)' : ''}.${x.invoice ? ` Invoice ${x.invoice}.` : ''}`, papers, see, test] };
}

/** Keeps a Latin name, number or price in one piece inside Arabic text. */
const iso = (s: string) => `\u2068${s}\u2069`;

/** Bookings keep a summary in English ("LHR → JED · 10 Feb 2027 · 2 passengers"); its last part is put into Arabic here. */
const arabicTrip = (summary: string) => {
  const parts = summary.split(' · '), last = parts.pop()!;
  const words = last.split(', ').map((x) => /^(\d+) (passenger|traveller|room|guest)s?$/.exec(x));
  if (!parts.length || !words.every(Boolean)) return iso(summary);
  const word: Record<string, string> = { passenger: 'المسافرون', traveller: 'المسافرون', room: 'الغرف', guest: 'الضيوف' };
  return `${iso(parts.join(' · '))}، ${words.map((w) => `${word[w![2]]}: ${w![1]}`).join('، ')}`;
};

function arabic(b: BookingRow, kind: BookingMailKind, total: string, x: BookingMailInput): Letter & { subject: string } {
  const hotel = b.category === 'hotels', tour = b.category === 'tours';
  const link = `${x.site}/ar/booking/?ref=${b.ref}`, trip = arabicTrip(b.summary), ref = iso(b.ref), sum = iso(total);
  const see = `عرض حجزك: ${link} (استخدم البريد الإلكتروني الذي حجزت به).`;
  const test = b.test_mode ? 'هذا حجز تجريبي: لم يُحجز أي شيء فعليًا.' : '';
  const help = 'إذا احتجت إلى مساعدة، فردّ على هذه الرسالة أو تواصل معنا عبر واتساب.';
  const hold = 'إذا ظهر لدى البنك مبلغ محجوز لهذه العملية، فسيُلغى تلقائيًا خلال بضعة أيام.';
  if (kind === 'requested') return {
    subject: `استلمنا طلب الحجز ${b.ref}`, locale: 'ar',
    lines: [`حفظنا طلب الحجز الخاص بك: ${trip}.`, `رقم الطلب: ${ref}. السعر: ${sum}.`, 'لم يُحجز أي شيء ولم يُدفع أي مبلغ بعد. سيتأكد فريقنا من السعر ويتفق معك على طريقة الدفع ثم يُتم الحجز.', x.whatsapp ? 'إذا لم ترسله إلينا عبر واتساب بعد، يمكنك ذلك من هنا:' : ''],
    ...(x.whatsapp ? { button: { label: 'إرسال الحجز عبر واتساب', url: x.whatsapp } } : {}),
    after: [`عرض طلبك: ${link} (استخدم البريد الإلكتروني الذي حجزت به).`, test],
  };
  if (kind === 'pending') return { subject: `حجزك ${b.ref} بانتظار التأكيد`, locale: 'ar', lines: [
    `أرسلنا حجزك إلى منظم الجولة: ${trip}.`, 'ما زال الحجز بحاجة إلى تأكيد. يستغرق ذلك عادةً بضع ساعات وقد يصل إلى 72 ساعة. يُرجى عدم الحجز مرة أخرى في هذه الأثناء.',
    `لن يُخصم مبلغ ${sum} من بطاقتك إلا عند تأكيد الجولة.`, see, test,
  ] };
  // the reason is kept in English for staff, so it is left out here
  if (kind === 'failed') return { subject: `تعذّر إتمام حجزك ${b.ref}`, locale: 'ar', lines: [
    `تعذّر إتمام حجزك: ${trip}.`, b.pay_mode === 'supplier' ? hold : b.pay_mode === 'team' ? '' : 'لم يُخصم أي مبلغ من بطاقتك، وأُلغي المبلغ المحجوز عليها.', help, test,
  ] };
  const papers = x.papers?.confirmation ? `تجد مع هذه الرسالة تأكيد الحجز${x.papers.invoice ? ' والفاتورة' : ''} بصيغة ${iso('PDF')}.` : '';
  return { subject: `تم تأكيد حجزك ${b.ref}`, locale: 'ar', lines: tour
    ? [`تم حجز جولتك: ${trip}.`, `رقم الحجز: ${iso(b.supplier_ref || b.ref)}.`, `إجمالي المبلغ المدفوع: ${sum} (حصّل المبلغ شريكنا في الجولات، وهو بائع هذه الجولة).`, 'ستصلك التذكرة في رسالة منفصلة من شريكنا في الجولات، وقد يتواصل معك منظم الجولة بشأن حجزك.', see, test]
    : [`${hotel ? 'تم حجز فندقك' : 'تم حجز رحلتك'}: ${trip}.`, `${hotel ? 'رقم تأكيد الفندق' : 'رقم حجز شركة الطيران'}: ${b.supplier_ref ? iso(b.supplier_ref) : 'تجده في صفحة حجزك'}.`, `إجمالي المبلغ المدفوع: ${sum}${b.pay_mode === 'supplier' ? ` (حصّل المبلغ شريكنا في الحجز ${iso('LiteAPI')})` : ''}.${x.invoice ? ` الفاتورة: ${iso(x.invoice)}.` : ''}`, papers, see, test] };
}
