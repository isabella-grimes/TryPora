/**
 * In-memory stand-in for the parts of Cloudflare Email Service TryPora uses (REST API: send, limits), for tests and local
 * development. Checks the request the way the published schema does; nothing is ever delivered. GET <base>/sent shows what
 * was "sent". Addresses to try: bounce@…, blocked@…, limit@…, busy@… and later@… behave like their names.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (result: unknown) => json({ success: true, errors: [], messages: [], result });
const no = (status: number, code: number, message: string) => json({ success: false, errors: [{ code, message: `email.sending.error.${message}` }], messages: [], result: null }, status);

export const MOCK_EMAIL = { account: 'ab'.repeat(16), token: 'local-mock-email-token-0123456789abcdefgh', domain: 'trypora.example.invalid' };

const ALLOWED = new Set(['from', 'to', 'cc', 'bcc', 'subject', 'text', 'html', 'reply_to', 'headers', 'attachments']);
const isAddress = (a: any) => (typeof a === 'string' ? /^[\x20-\x7E]+$/.test(a) : !!a && typeof a.address === 'string' && Object.keys(a).every((k) => k === 'address' || k === 'name'));

export function createEmailMock(base: string) {
  const state = { sent: [] as any[], calls: 0, down: false, anyone: true };
  async function handle(req: Request): Promise<Response | null> {
    if (!req.url.startsWith(base + '/')) return null;
    const path = req.url.slice(base.length).replace(/\?.*$/, '');
    if (path === '/sent') return json(state.sent.map((m) => ({ ...m, attachments: m.attachments?.map((a: any) => ({ ...a, content: `${a.content.length} characters` })) })));
    const m = /^\/accounts\/([^/]+)\/email\/sending\/(send|limits)$/.exec(path);
    if (!m) return no(404, 10000, 'not_found');
    state.calls++;
    if (state.down) return json({ error: 'bad gateway' }, 502);
    if (req.headers.get('authorization') !== `Bearer ${MOCK_EMAIL.token}`) return no(401, 10101, 'authentication.unauthorized');
    if (m[1] !== MOCK_EMAIL.account) return json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }], messages: [], result: null }, 403);
    if (m[2] === 'limits') return ok({ quota: { value: 200, unit: 'day' }, usage: { sent: state.sent.length, over_quota: false, resets_at: null }, recipient_mode: state.anyone ? 'arbitrary' : 'verified' });
    const b: any = await req.json().catch(() => null);
    const files = b?.attachments ?? [];
    if (!b || Object.keys(b).some((k) => !ALLOWED.has(k)) || !isAddress(b.from) || !isAddress(b.to) || (b.reply_to !== undefined && !isAddress(b.reply_to)) || typeof b.subject !== 'string' || !(b.text || b.html)
      || !files.every((f: any) => typeof f.content === 'string' && f.filename && f.type && f.disposition === 'attachment')) return no(400, 10001, 'invalid_request_schema');
    const from = String(b.from.address ?? b.from), to = String(b.to.address ?? b.to), who = to.split('@')[0];
    if (!from.endsWith('@' + MOCK_EMAIL.domain)) return no(400, 10202, 'email.invalid');
    if (who === 'blocked') return no(400, 10205, 'email.recipient_suppressed');
    if (who === 'limit') return no(429, 10004, 'throttled');
    if (who === 'busy') return no(500, 10002, 'internal_server');
    state.sent.push(b);
    const list = (x: boolean) => (x ? [to] : []);
    return ok({ message_id: `<mock${state.sent.length}@${MOCK_EMAIL.domain}>`, delivered: list(!['bounce', 'later'].includes(who)), queued: list(who === 'later'), permanent_bounces: list(who === 'bounce'), suppressed_recipients: [] });
  }
  return { handle, state, base };
}
