/** Cloudflare R2 over its S3 API: put, get, list and delete, signed with AWS Signature Version 4. */
import { createHash, createHmac } from 'node:crypto';
import type { Readable } from 'node:stream';
import { request } from 'undici';
import type { R2Place } from '../../src/backups';
import { BackupError } from './box';

export class R2Error extends BackupError {
  constructor(readonly code: string, readonly status: number, message: string) { super(message); }
}

const sha = (b: string) => createHash('sha256').update(b).digest('hex');
const mac = (k: Buffer | string, s: string) => createHmac('sha256', k).update(s).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html */
export function sign(p: Pick<R2Place, 'id' | 'secret'>, method: string, url: URL, headers: Record<string, string>, bodySha: string, when = new Date(), region = 'auto'): Record<string, string> {
  const stamp = when.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = stamp.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const all: Record<string, string> = { ...headers, host: url.host, 'x-amz-content-sha256': bodySha, 'x-amz-date': stamp };
  const names = Object.keys(all).sort();
  const query = [...url.searchParams].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const canonical = [method, url.pathname, query, ...names.map((n) => `${n}:${all[n].trim()}`), '', names.join(';'), bodySha].join('\n');
  const key = mac(mac(mac(mac('AWS4' + p.secret, day), region), 's3'), 'aws4_request');
  const signature = mac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha(canonical)].join('\n')).toString('hex');
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${p.id}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}` };
}

function plainly(p: R2Place, status: number, code: string): string {
  switch (code) {
    case 'Unauthorized': case 'InvalidAccessKeyId': return 'Cloudflare does not know this Access Key ID. Copy both keys again, or make a new token';
    case 'SignatureDoesNotMatch': return 'The Secret Access Key does not belong to this Access Key ID. Copy both keys again, or make a new token';
    case 'AccessDenied': return `This token may not do that. It needs "Object Read & Write" for the bucket ${p.bucket}`;
    case 'NoSuchBucket': return `There is no bucket ${p.bucket} at this address. Copy the address again from the bucket's settings`;
    case 'NotEntitled': return 'R2 is not switched on in this Cloudflare account';
    case 'RequestTimeTooSkewed': return "This server's clock is wrong, so Cloudflare refuses its requests";
    case 'ObjectLockedByBucketPolicy': return 'A lock rule of the bucket protects this file';
    default: return `Cloudflare R2 answered with an error (${code || status})`;
  }
}

interface Ask { query?: Record<string, string>; type?: string; body?: string | Readable; length?: number; sha256?: string; signal?: AbortSignal }
async function call(p: R2Place, method: 'GET' | 'PUT' | 'DELETE', key: string, a: Ask = {}) {
  const url = new URL(`${p.base}/${p.bucket}${key ? '/' + key.split('/').map(enc).join('/') : ''}`);
  for (const [k, v] of Object.entries(a.query ?? {})) url.searchParams.set(k, v);
  const text = typeof a.body === 'string' ? a.body : '';
  const headers = sign(p, method, url, {
    ...(a.body !== undefined ? { 'content-type': a.type ?? 'application/octet-stream', 'content-length': String(a.length ?? Buffer.byteLength(text)) } : {}),
  }, a.sha256 ?? sha(text));
  let res;
  try { res = await request(url, { method, headers, body: a.body, signal: a.signal }); } catch (e) {
    if (a.signal?.aborted) throw new BackupError('Cloudflare R2 took too long');
    throw new R2Error('no_answer', 0, `Cloudflare R2 could not be reached (${(e as NodeJS.ErrnoException).code || (e as Error).message})`);
  }
  if (res.statusCode >= 200 && res.statusCode < 300) return res;
  let xml = '';
  for await (const b of res.body) { if (xml.length < 10_000) xml += b; }
  const code = /<Code>([^<]{1,80})<\/Code>/.exec(xml)?.[1] ?? '';
  throw new R2Error(code, res.statusCode, plainly(p, res.statusCode, code));
}

export async function put(p: R2Place, key: string, a: Required<Pick<Ask, 'body'>> & Ask) { await (await call(p, 'PUT', key, a)).body.dump(); }
export const get = async (p: R2Place, key: string, signal?: AbortSignal): Promise<Readable> => (await call(p, 'GET', key, { signal })).body;
export async function remove(p: R2Place, key: string, signal?: AbortSignal) { await (await call(p, 'DELETE', key, { signal })).body.dump(); }

/** Names and sizes of everything that starts with `prefix`. */
export async function list(p: R2Place, prefix: string, signal?: AbortSignal): Promise<{ key: string; bytes: number }[]> {
  const out: { key: string; bytes: number }[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const xml = await (await call(p, 'GET', '', { signal, query: { 'list-type': '2', prefix, ...(next ? { 'continuation-token': next } : {}) } })).body.text();
    for (const [, one] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) out.push({ key: /<Key>([^<]*)<\/Key>/.exec(one)?.[1] ?? '', bytes: Number(/<Size>(\d+)<\/Size>/.exec(one)?.[1] ?? 0) });
    next = /<IsTruncated>true</.test(xml) ? /<NextContinuationToken>([^<]+)</.exec(xml)?.[1]?.replace(/&amp;/g, '&') : undefined;
    if (!next) break;
  }
  return out;
}
