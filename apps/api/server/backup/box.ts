/**
 * A backup as one locked file. It is locked on this server, before it is sent anywhere.
 *
 * - The recovery key opens it. The server shows that key once and does not keep it: it holds only a public key, which
 *   locks files but opens none, and a writer key. Someone who gets into the server cannot read the older backups.
 * - The writer key goes into every file's own key, so a file made by anybody else does not open, not even one made
 *   with the public key that every backup carries in its first lines.
 *
 * Layout: one line that names the format, one line of JSON (when, for which key), then AES-256-GCM over a gzip stream,
 * then the 16-byte seal. Inside the stream: one line of JSON (Contents), then the database file.
 */
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { fromBase32, toBase32 } from '../../src/two-step';

const FORMAT = 'GRACELINK BACKUP 1\n';
const SEAL = 16;

/** A reason to show to people as it is. */
export class BackupError extends Error {}
const damaged = () => new BackupError('This copy is damaged or incomplete');

export interface LockKeys { publicKey: string; writerKey: string }
export interface Contents {
  at: string;
  site: string;
  /** the server's ENCRYPTION_KEY: without it nobody can read the saved API keys and the passengers' details */
  encryptionKey: string;
  bytes: number;
  sha256: string;
  counts: Record<string, number>;
}
interface Head { at: string; to: string; from: string }

// ---------- keys ----------
const derive = (secret: Uint8Array, salt: Uint8Array, use: string, bytes: number) => Buffer.from(hkdfSync('sha256', secret, salt, `gracelink backup 1 ${use}`, bytes));
const privateKey = (raw: Buffer) => createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), raw]), format: 'der', type: 'pkcs8' });
const publicKey = (raw: Buffer) => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), raw]), format: 'der', type: 'spki' });
const rawPublic = (k: KeyObject) => k.export({ format: 'der', type: 'spki' }).subarray(-32);

const seedOf = (recoveryKey: string): Buffer => {
  // these digits are not used in a key, so they can only be letters that look like them
  const s = recoveryKey.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/[\s-]/g, '');
  if (!/^[A-Z2-7]{32}$/.test(s)) throw new BackupError('This is not a recovery key. It has 8 groups of 4 letters and digits');
  return Buffer.from(fromBase32(s));
};

/** 160 random bits, in 8 groups of 4. */
export const newRecoveryKey = () => toBase32(randomBytes(20)).match(/.{4}/g)!.join('-');

export function lockKeysOf(recoveryKey: string): LockKeys {
  const seed = seedOf(recoveryKey);
  return {
    publicKey: rawPublic(createPublicKey(privateKey(derive(seed, Buffer.alloc(0), 'open', 32)))).toString('base64url'),
    writerKey: derive(seed, Buffer.alloc(0), 'write', 32).toString('base64url'),
  };
}
/** A short name that tells recovery keys apart. It is in the name of every backup. */
export const keyName = (pub: string) => toBase32(createHash('sha256').update(Buffer.from(pub, 'base64url')).digest()).slice(0, 4);

/** Key and nonce of one file: no two files share them. */
const fileKey = (shared: Buffer, writerKey: string, h: Head) =>
  derive(Buffer.concat([shared, Buffer.from(writerKey, 'base64url')]), Buffer.concat([Buffer.from(h.from, 'base64url'), Buffer.from(h.to, 'base64url')]), 'file', 44);

/** The file key, worked out from the recovery key. */
export const withRecoveryKey = (recoveryKey: string) => {
  const keys = lockKeysOf(recoveryKey), mine = privateKey(derive(seedOf(recoveryKey), Buffer.alloc(0), 'open', 32));
  return (h: Head): Buffer => {
    if (h.to !== keys.publicKey) throw new BackupError(`This copy opens with the recovery key ${keyName(h.to)}. The key you entered is ${keyName(keys.publicKey)}`);
    try { return fileKey(diffieHellman({ privateKey: mine, publicKey: publicKey(Buffer.from(h.from, 'base64url')) }), keys.writerKey, h); } catch { throw damaged(); }
  };
};

// ---------- lock ----------
export async function lock(database: string, target: string, keys: LockKeys, contents: Contents): Promise<{ bytes: number; sha256: string; key: Buffer }> {
  const once = generateKeyPairSync('x25519');
  const h: Head = { at: contents.at, to: keys.publicKey, from: rawPublic(once.publicKey).toString('base64url') };
  const key = fileKey(diffieHellman({ privateKey: once.privateKey, publicKey: publicKey(Buffer.from(keys.publicKey, 'base64url')) }), keys.writerKey, h);
  const head = Buffer.from(FORMAT + JSON.stringify(h) + '\n');
  const cipher = createCipheriv('aes-256-gcm', key.subarray(0, 32), key.subarray(32));
  cipher.setAAD(head);
  const hash = createHash('sha256');
  let bytes = 0;
  const count = (b: Buffer) => { hash.update(b); bytes += b.length; return b; };
  await pipeline(
    async function* () { yield Buffer.from(JSON.stringify(contents) + '\n'); yield* createReadStream(database, { highWaterMark: 1 << 18 }); },
    createGzip(), cipher,
    async function* (locked: AsyncIterable<Buffer>) { yield count(head); for await (const b of locked) yield count(b); yield count(cipher.getAuthTag()); },
    createWriteStream(target, { mode: 0o600, flags: 'wx' }),
  );
  return { bytes, sha256: hash.digest('hex'), key };
}

// ---------- open ----------
/**
 * Opens a copy while it is read, and checks every byte of it. Without `target` it only checks.
 * What was written to `target` counts only when this has finished without an error.
 */
export async function open(source: AsyncIterable<Uint8Array>, keyFor: (h: Head) => Buffer, target?: string): Promise<Contents> {
  const chunks = source[Symbol.asyncIterator]();
  let start = Buffer.alloc(0), end = -1;
  while (end < 0) {
    const n = await chunks.next();
    if (n.done) throw damaged();
    start = Buffer.concat([start, n.value]);
    if (start.subarray(0, FORMAT.length).toString() !== FORMAT.slice(0, start.length)) throw new BackupError('This is not a GraceLink backup');
    end = start.indexOf('\n', FORMAT.length);
    if (end < 0 && start.length > 2000) throw damaged();
  }
  const head = start.subarray(0, end + 1);
  let h: Head;
  try { h = JSON.parse(head.subarray(FORMAT.length).toString()); } catch { throw damaged(); }
  if (![h.to, h.from].every((k) => typeof k === 'string' && /^[\w-]{43}$/.test(k))) throw damaged();
  const key = keyFor(h);
  const decipher = createDecipheriv('aes-256-gcm', key.subarray(0, 32), key.subarray(32), { authTagLength: SEAL });
  decipher.setAAD(head);

  const hash = createHash('sha256');
  let contents: Contents | null = null, line = Buffer.alloc(0), bytes = 0, sourceFailed: unknown = null;
  async function* locked() {
    let hold = start.subarray(end + 1);
    for (;;) {
      if (hold.length > SEAL) { yield hold.subarray(0, -SEAL); hold = hold.subarray(-SEAL); }
      let n;
      try { n = await chunks.next(); } catch (e) { sourceFailed = e; throw e; }
      if (n.done) break;
      hold = Buffer.concat([hold, n.value]);
    }
    if (hold.length < SEAL) throw damaged();
    decipher.setAuthTag(hold);
  }
  async function* database(plain: AsyncIterable<Buffer>) {
    for await (let b of plain) {
      if (!contents) {
        line = Buffer.concat([line, b]);
        const cut = line.indexOf('\n');
        if (cut < 0) { if (line.length > 20_000) throw damaged(); continue; }
        contents = JSON.parse(line.subarray(0, cut).toString());
        b = line.subarray(cut + 1);
      }
      hash.update(b); bytes += b.length;
      yield b;
    }
  }
  try {
    if (target) await pipeline(locked, decipher, createGunzip(), database, createWriteStream(target, { mode: 0o600 }));
    else await pipeline(locked, decipher, createGunzip(), database, async (all: AsyncIterable<Buffer>) => { for await (const _ of all) { /* read to the end */ } });
  } catch (e) {
    if (sourceFailed || e instanceof BackupError || (e as NodeJS.ErrnoException).code === 'ENOSPC') throw e;
    throw damaged(); // the seal, the gzip stream or the first line is not what was written
  }
  const c = contents as Contents | null;
  if (!c || c.bytes !== bytes || c.sha256 !== hash.digest('hex')) throw damaged();
  return c;
}
