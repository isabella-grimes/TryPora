/** A small, strict Cloudflare R2: checks every signature and body hash, answers in the real error format, lists two at a time. */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sign } from '../server/backup/r2';

export const R2 = { id: '0123456789abcdef0123456789abcdef', secret: 'ab'.repeat(32), bucket: 'gracelink-backups', account: 'f'.repeat(32) };
export const R2_ADDRESS = `https://${R2.account}.eu.r2.cloudflarestorage.com`;

export async function fakeR2() {
  const files = new Map<string, Buffer>(), asked: string[] = [];
  const mode = { fail: 0, corrupt: false, locked: new Set<string>(), readOnly: false };
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const b of req) parts.push(b as Buffer);
    const body = Buffer.concat(parts), url = new URL(req.url!, `http://${req.headers.host}`), h = req.headers as Record<string, string>;
    const no = (status: number, code: string) => { res.writeHead(status, { 'content-type': 'application/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`); };
    const [, bucket, ...rest] = url.pathname.split('/'), key = decodeURIComponent(rest.join('/'));
    asked.push(`${req.method} ${key || '?' + (url.searchParams.get('prefix') ?? '')}`);
    if (mode.fail > 0) { mode.fail--; return no(503, 'ServiceUnavailable'); }
    const auth = /^AWS4-HMAC-SHA256 Credential=(\w+)\/\d{8}\/auto\/s3\/aws4_request,SignedHeaders=([\w;-]+),Signature=[0-9a-f]{64}$/.exec(h.authorization ?? '');
    if (!auth || auth[1] !== R2.id) return no(401, 'Unauthorized');
    const signed = Object.fromEntries(auth[2].split(';').filter((n) => !['host', 'x-amz-date', 'x-amz-content-sha256'].includes(n)).map((n) => [n, h[n]]));
    const when = new Date(h['x-amz-date'].replace(/^(....)(..)(..T..)(..)(..Z)$/, '$1-$2-$3:$4:$5'));
    if (sign(R2, req.method!, url, signed, h['x-amz-content-sha256'], when).authorization !== h.authorization) return no(403, 'SignatureDoesNotMatch');
    if (createHash('sha256').update(body).digest('hex') !== h['x-amz-content-sha256']) return no(400, 'XAmzContentSHA256Mismatch');
    if (bucket !== R2.bucket) return no(404, 'NoSuchBucket');
    if (req.method !== 'GET' && mode.readOnly) return no(403, 'AccessDenied');
    if (req.method === 'PUT') { files.set(key, body); return res.writeHead(200).end(); }
    if (req.method === 'DELETE') { if (mode.locked.has(key)) return no(409, 'ObjectLockedByBucketPolicy'); files.delete(key); return res.writeHead(204).end(); }
    if (key) {
      const f = files.get(key);
      if (!f) return no(404, 'NoSuchKey');
      const out = Buffer.from(f);
      if (mode.corrupt && key.startsWith('backups/')) out[Math.floor(out.length / 2)] ^= 1;
      return res.writeHead(200).end(out);
    }
    const all = [...files.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort(), from = Number(url.searchParams.get('continuation-token')?.replace('a&/=', '') ?? 0), page = all.slice(from, from + 2), more = from + 2 < all.length;
    res.writeHead(200).end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>a&amp;/=${from + 2}</NextContinuationToken>` : ''}${page.map((k) => `<Contents><Key>${k}</Key><Size>${files.get(k)!.length}</Size></Contents>`).join('')}</ListBucketResult>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, files, asked, mode, place: { base, bucket: R2.bucket, id: R2.id, secret: R2.secret }, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
