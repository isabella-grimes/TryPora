/** Write an email to a customer: used on a booking, on a CRM contact and on the Email page. It goes out in GraceLink's look, and answers go to the team's mailbox. */
import { useState } from 'preact/hooks';
import { post } from './api';
import { ErrorBox, Field, Text, useAsync } from './ui';

export interface SendMailProps {
  /** a booking's customer or a CRM contact; empty: the address is typed */
  target?: { booking_id: string } | { contact_id: string };
  to?: string;
  subject?: string;
  /** papers this booking has */
  papers?: { confirmation: boolean; invoice: boolean };
  onSent: () => void;
  onCancel?: () => void;
}

export function SendMail(p: SendMailProps) {
  const empty = { to: '', subject: p.subject ?? '', text: '', confirmation: false, invoice: false };
  const [m, setM] = useState(empty);
  const [sent, setSent] = useState('');
  const a = useAsync<void>();
  const to = p.target ? p.to : m.to.trim();
  const send = () => a.run(async () => {
    setSent('');
    const r = await post('/mail/send', { ...(p.target ?? { to }), subject: m.subject, text: m.text, confirmation: m.confirmation, invoice: m.invoice });
    setSent(r.status === 'queued' ? `Cloudflare has the email and is still delivering it to ${to}.` : `Sent to ${to}.`);
    setM(empty);
    p.onSent();
  });
  const paper = (k: 'confirmation' | 'invoice') => p.papers?.[k] && (
    <label class="row"><input type="checkbox" checked={m[k]} onChange={(e) => setM({ ...m, [k]: (e.target as HTMLInputElement).checked })} /> Attach the {k} PDF</label>
  );
  return (
    <form class="stack" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {p.target ? <p class="muted small" style="margin:0;overflow-wrap:anywhere">To {p.to}</p>
        : <Field label="To"><Text type="email" value={m.to} onInput={(v) => setM({ ...m, to: v })} placeholder="customer@example.com" /></Field>}
      <Field label="Subject"><Text value={m.subject} onInput={(v) => setM({ ...m, subject: v })} /></Field>
      <Field label="Message" hint="GraceLink's name and company details are added around it. English and Arabic both work.">
        <textarea rows={7} maxLength={3500} dir="auto" value={m.text} onInput={(e) => setM({ ...m, text: (e.target as HTMLTextAreaElement).value })} />
      </Field>
      {(p.papers?.confirmation || p.papers?.invoice) && <div class="row wrap">{paper('confirmation')}{paper('invoice')}</div>}
      <ErrorBox error={a.error} />
      {sent && <p class="okmsg" role="status">{sent}</p>}
      <div class="row wrap">
        <button class="b primary" disabled={a.busy || !to || m.subject.trim().length < 2 || m.text.trim().length < 2}>{a.busy ? 'Sending…' : 'Send email'}</button>
        {p.target && !sent && <a class="b ghost" href={`mailto:${p.to}?${new URLSearchParams({ subject: m.subject, body: m.text }).toString().replace(/\+/g, '%20')}`}>Use my own mail app</a>}
        {p.onCancel && <button type="button" class="b ghost" onClick={p.onCancel}>{sent ? 'Close' : 'Cancel'}</button>}
      </div>
    </form>
  );
}
