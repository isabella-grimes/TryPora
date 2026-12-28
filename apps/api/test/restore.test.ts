/**
 * Bringing a backup back, with the real deploy/server/restore.sh and the real server. Only `docker` is a stand-in: it
 * runs the container's commands here, with the variables of .env and a folder instead of /data.
 */
import { execFile, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeDb } from '../dev/node-db';
import { keyName, lockKeysOf, newRecoveryKey } from '../server/backup/box';
import { copyName, makeBackup } from '../server/backup/job';
import { decryptSecret, encryptSecret } from '../src/security';
import { fakeR2, R2, R2_ADDRESS } from './fake-r2';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const KEY_A = Buffer.alloc(32, 1).toString('base64'), KEY_B = Buffer.alloc(32, 2).toString('base64');
const recovery = newRecoveryKey(), name = keyName(lockKeysOf(recovery).publicKey);
let r2: Awaited<ReturnType<typeof fakeR2>>, top: string, sealed: Buffer;
const freePort = () => new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });

const STAND_IN = `#!/usr/bin/env bash
# compose run|stop|up|ps|cp|logs, and inspect
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"; data="$here/data"
echo "$*" >> "$here/docker.log"
running() { [[ -f "$here/api.pid" ]] && kill -0 "$(cat "$here/api.pid")" 2>/dev/null; }
vars() { grep -v '^#' "$here/server/.env"; }
if [[ "$1" == inspect ]]; then curl -fs -o /dev/null "http://127.0.0.1:$(cat "$here/port")/api/health" && echo healthy || echo starting; exit 0; fi
shift; cmd="$1"; shift
case "$cmd" in
  run)
    while [[ "$1" == -* ]]; do shift; done; shift
    args=(); for a in "$@"; do args+=("\${a//\\/data\\//$data/}"); done
    cd "${ROOT}"; exec env -i PATH="$PATH" HOME="$HOME" DATA_DIR="$data" $(vars) "\${args[@]}" ;;
  stop) if running; then p="$(cat "$here/api.pid")"; kill "$p"; while kill -0 "$p" 2>/dev/null; do sleep .05; done; fi; rm -f "$here/api.pid" ;;
  up)
    if [[ -f "$here/break-start" ]]; then rm "$here/break-start"; echo 0 > "$here/nap"; exit 0; fi
    echo .2 > "$here/nap"
    running && exit 0
    ( cd "${ROOT}"; exec env -i PATH="$PATH" HOME="$HOME" DATA_DIR="$data" PORT="$(cat "$here/port")" $(vars) node --experimental-sqlite --disable-warning=ExperimentalWarning --import tsx apps/api/server/node.ts ) > "$here/api.log" 2>&1 < /dev/null &
    echo $! > "$here/api.pid" ;;
  ps) running && echo container || true ;;
  cp) from="\${1#api:}"; cp "\${from//\\/data\\//$data/}" "$2" ;;
  logs) tail -n 20 "$here/api.log" 2>/dev/null || true ;;
  *) echo "stand-in: $cmd?" >&2; exit 9 ;;
esac
`;

interface Server { dir: string; file: string; env: () => string; docker: (...a: string[]) => Promise<void>; restore: (typed: string[], arg?: string) => Promise<{ code: number | null; out: string }>; rows: () => string[]; backups: () => string[] }
/** A server of its own: .env, database, port. */
async function server(key: string, people: string[], site = 'https://gracelinktravel.com', more = ''): Promise<Server> {
  const dir = mkdtempSync(join(top, 's-')), file = join(dir, 'data', 'gracelink.sqlite');
  for (const d of ['bin', 'data', 'server']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'bin', 'docker'), STAND_IN); chmodSync(join(dir, 'bin', 'docker'), 0o755);
  // two seconds between looks are for a real server; one that will never start need not be waited for
  writeFileSync(join(dir, 'server', 'restore.sh'), readFileSync(join(ROOT, 'deploy/server/restore.sh'), 'utf8').replace('sleep 2', 'sleep "$(cat ../nap)"').replace('seq 1 60', 'seq 1 75'));
  writeFileSync(join(dir, 'server', '.env'), `SITE_ADDRESS=x\nENCRYPTION_KEY=${key}\nSETUP_TOKEN=setup\nIP_HASH_SALT=s\nPUBLIC_SITE_URL=${site}\nGEOIP=off\n${more}`);
  writeFileSync(join(dir, 'port'), String(await freePort()));
  if (people.length) await fill(file, key, people);
  const env = { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: process.env.HOME! };
  return {
    dir, file, env: () => readFileSync(join(dir, 'server', '.env'), 'utf8'),
    docker: (...a) => new Promise((r, no) => execFile(join(dir, 'bin', 'docker'), a, { env }, (e) => (e ? no(e) : r()))),
    restore: (typed, arg) => new Promise((r) => {
      const p = spawn('bash', [join(dir, 'server', 'restore.sh'), ...(arg ? [arg] : [])], { env, cwd: dir });
      let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (b) => { out += b; });
      p.on('close', (code) => r({ code, out }));
      p.stdin.end(typed.map((l) => l + '\n').join(''));
    }),
    rows: () => { const d = new DatabaseSync(file, { readOnly: true }); try { return (d.prepare('SELECT email FROM users ORDER BY email').all() as { email: string }[]).map((x) => x.email); } finally { d.close(); } },
    backups: () => (existsSync(join(dir, 'server', 'backups')) ? readdirSync(join(dir, 'server', 'backups')).sort() : []),
  };
}
async function fill(file: string, key: string, people: string[]) {
  const db = new NodeDb(file);
  db.raw.exec('PRAGMA journal_mode = WAL');
  for (const p of people) await db.run("INSERT INTO users(id,email,role,password_hash,created_at) VALUES(?,?,'super_admin','x',1)", p, p);
  await db.run('INSERT INTO sessions(id_hash,user_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)', 'h', people[0], 'c', 1, 9e15, 1);
  await db.run('INSERT INTO app_secrets(name,ciphertext,hint,updated_at) VALUES(?,?,?,?)', 'stripe', await encryptSecret('sk_saved_long_ago', key, 'app:stripe'), 'x', 1);
  await db.run("INSERT INTO settings(key,value,updated_at) VALUES('_backup_setup',?,1)", JSON.stringify(JSON.stringify({ address: 'x', publicKey: 'y', on: true, keepDays: 30 })));
  db.raw.close();
}
const setupOf = (file: string) => { const d = new DatabaseSync(file, { readOnly: true }); try { return JSON.parse(JSON.parse((d.prepare("SELECT value FROM settings WHERE key='_backup_setup'").get() as { value: string }).value)); } finally { d.close(); } };
const count = (file: string, table: string) => { const d = new DatabaseSync(file, { readOnly: true }); try { return Number((d.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n); } finally { d.close(); } };

beforeAll(async () => {
  top = mkdtempSync(join(tmpdir(), 'gl-restore-'));
  r2 = await fakeR2();
  const file = join(top, 'first-server.sqlite');
  await fill(file, KEY_A, ['ann@example.com', 'ben@example.com']);
  const made = await makeBackup({ file, tmp: join(top, 'tmp'), place: r2.place, keys: lockKeysOf(recovery), encryptionKey: KEY_A, site: 'https://gracelinktravel.com', keepDays: 30 });
  sealed = r2.files.get(made.key)!;
  r2.files.set(copyName(new Date('2030-01-01T00:00:00Z'), lockKeysOf(recovery).publicKey), sealed);
});
const servers: Server[] = [];
const make = async (...a: Parameters<typeof server>) => { const s = await server(...a); servers.push(s); return s; };
afterAll(async () => { await Promise.all(servers.map((s) => s.docker('compose', 'stop', 'api').catch(() => {}))); await r2.close(); rmSync(top, { recursive: true, force: true }); });

describe.concurrent('restore.sh', () => {
  it('brings a locked copy to a new server: data, encryption key and all', async () => {
    const s = await make(KEY_B, ['new@example.com']);
    writeFileSync(join(s.dir, 'copy.glbackup'), sealed);
    await s.docker('compose', 'up', '-d', 'api');
    const r = await s.restore([recovery.toLowerCase(), 'RESTORE'], join(s.dir, 'copy.glbackup'));
    expect(r.out).toContain('0 bookings, 0 invoices, 0 payments, 2 admins');
    expect(r.out).toContain('0 bookings, 0 invoices, 0 payments, 1 admins');
    expect(r.out).toContain('Restored.');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(KEY_A); expect(r.out.toUpperCase()).not.toContain(recovery);
    expect(s.rows()).toEqual(['ann@example.com', 'ben@example.com']);
    expect(count(s.file, 'sessions')).toBe(0);
    expect(setupOf(s.file).on).toBe(true); // the same website: its nightly backup goes on
    expect(s.env()).toBe(`SITE_ADDRESS=x\nSETUP_TOKEN=setup\nIP_HASH_SALT=s\nPUBLIC_SITE_URL=https://gracelinktravel.com\nGEOIP=off\nENCRYPTION_KEY=${KEY_A}\n`);
    // what was there before is kept, with its own key
    const kept = s.backups();
    expect(kept).toEqual([expect.stringMatching(/^before-restore-\d{8}-\d{6}\.env$/), expect.stringMatching(/^before-restore-\d{8}-\d{6}\.sqlite$/)]);
    expect(readFileSync(join(s.dir, 'server', 'backups', kept[0]), 'utf8')).toContain(KEY_B);
    expect(count(join(s.dir, 'server', 'backups', kept[1]), 'users')).toBe(1);
    for (const f of kept) expect(statSync(join(s.dir, 'server', 'backups', f)).mode & 0o077).toBe(0);
    expect(readdirSync(join(s.dir, 'data'))).not.toContain('restore');
    // the server runs, and the key in .env opens the saved API keys again
    const d = new DatabaseSync(s.file, { readOnly: true }), saved = (d.prepare("SELECT ciphertext FROM app_secrets WHERE name='stripe'").get() as { ciphertext: string }).ciphertext; d.close();
    expect(await decryptSecret(saved, /ENCRYPTION_KEY=(.*)/.exec(s.env())![1], 'app:stripe')).toBe('sk_saved_long_ago');
    const port = readFileSync(join(s.dir, 'port'), 'utf8');
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
  }, 60_000);

  it('puts everything back when GraceLink does not start with the copy', async () => {
    const s = await make(KEY_B, ['new@example.com']), before = s.env();
    writeFileSync(join(s.dir, 'copy.glbackup'), sealed);
    writeFileSync(join(s.dir, 'break-start'), '');
    const r = await s.restore([recovery, 'RESTORE'], join(s.dir, 'copy.glbackup'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('Putting everything back'); expect(r.out).toContain('Nothing was restored.');
    expect(s.rows()).toEqual(['new@example.com']);
    expect(s.env()).toBe(before);
    expect(readdirSync(join(s.dir, 'data'))).not.toContain('restore');
    expect((await fetch(`http://127.0.0.1:${readFileSync(join(s.dir, 'port'), 'utf8')}/api/health`)).status).toBe(200);
  }, 60_000);

  it('takes a plain copy from backup.sh, and warns when its keys were saved with another ENCRYPTION_KEY', async () => {
    const s = await make(KEY_B, ['new@example.com']);
    cpSync(join(top, 'first-server.sqlite'), join(s.dir, 'plain.sqlite'));
    const r = await s.restore(['RESTORE'], join(s.dir, 'plain.sqlite'));
    expect(r.out).toContain('saved with another ENCRYPTION_KEY');
    expect(r.code).toBe(0);
    expect(s.rows()).toEqual(['ann@example.com', 'ben@example.com']);
    expect(s.env()).toContain(KEY_B);
  }, 60_000);

  it('shows the copies in R2 and brings back the one that was chosen', async () => {
    const dev = `ENVIRONMENT=development\nDEV_R2_BASE=${r2.base}\n`;
    // an empty server asks for the three values
    const s = await make(KEY_B, [], undefined, dev);
    const r = await s.restore([R2_ADDRESS, R2.id, R2.secret, '2', recovery, 'RESTORE']);
    expect(r.out).toMatch(new RegExp(`1 +01 Jan 2030 00:00 UTC +\\d+ KB +recovery key ${name}\\n +2 +\\d\\d \\w{3} \\d{4}`));
    expect(r.out).toContain('Restored.'); expect(r.out).not.toContain(R2.secret);
    expect(s.rows()).toEqual(['ann@example.com', 'ben@example.com']);
    // a server that is connected does not ask for them, and Enter takes the newest
    const t = await make(KEY_B, ['new@example.com'], undefined, dev), db = new NodeDb(t.file);
    await db.run("UPDATE settings SET value=? WHERE key='_backup_setup'", JSON.stringify(JSON.stringify({ address: `${R2_ADDRESS}/${R2.bucket}`, publicKey: 'y', on: true, keepDays: 30 })));
    for (const [n, v] of [['r2_access_key_id', R2.id], ['r2_secret_access_key', R2.secret]]) await db.run('INSERT INTO app_secrets(name,ciphertext,hint,updated_at) VALUES(?,?,?,?)', n, await encryptSecret(v, KEY_B, `app:${n}`), 'x', 1);
    db.raw.close();
    const u = await t.restore(['', recovery, 'no']);
    expect(u.out).toContain('2 admins'); expect(u.out).toContain('Nothing was changed');
    expect(u.out).not.toContain('Access Key ID');
  }, 60_000);

  it('changes nothing without the right key, a clear yes, or a copy it can trust', async () => {
    const s = await make(KEY_B, ['new@example.com']), before = s.env();
    const bent = Buffer.from(sealed); bent[bent.length - 200] ^= 1;
    const newer = join(s.dir, 'newer.sqlite'); cpSync(join(top, 'first-server.sqlite'), newer);
    { const d = new DatabaseSync(newer); d.exec("INSERT INTO _dev_migrations(name) VALUES('9999_from_the_future.sql')"); d.close(); }
    writeFileSync(join(s.dir, 'ok.glbackup'), sealed); writeFileSync(join(s.dir, 'bent.glbackup'), bent); writeFileSync(join(s.dir, 'other.txt'), 'hello');
    const cases: [string[], string, string][] = [
      [[recovery, 'yes'], 'ok.glbackup', 'Stopped. Nothing was changed'],
      [[recovery], 'ok.glbackup', 'Stopped'],
      [['nonsense', newRecoveryKey(), newRecoveryKey()], 'ok.glbackup', `opens with the recovery key ${name}`],
      [[recovery], 'bent.glbackup', 'damaged or incomplete'],
      [[recovery], 'other.txt', 'not a GraceLink backup'],
      [['RESTORE'], 'newer.sqlite', 'newer version of GraceLink'],
    ];
    const [first, ...rest] = cases;
    const r = await s.restore(first[0], join(s.dir, first[1]));
    expect(r.out).toContain(first[2]); expect(r.code).toBe(1);
    expect(readdirSync(join(s.dir, 'data'))).not.toContain('restore');
    // restore.sh stops when this step fails, whatever the reason: the step alone is enough for the others
    await Promise.all(rest.map(async ([typed, f, reason]) => {
      const data = mkdtempSync(join(s.dir, 'd-')); mkdirSync(join(data, 'restore')); cpSync(join(s.dir, f), join(data, 'restore', 'upload'));
      const x = await new Promise<{ code: number | null; out: string }>((done) => {
        const p = spawn(process.execPath, ['--experimental-sqlite', '--import', 'tsx', 'apps/api/server/backup/restore.ts', 'fetch'], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, DATA_DIR: data, ENCRYPTION_KEY: KEY_B } });
        let out = ''; for (const q of [p.stdout, p.stderr]) q.on('data', (b) => { out += b; });
        p.on('close', (code) => done({ code, out })); p.stdin.end(typed.map((l) => l + '\n').join(''));
      });
      expect(x.out, f).toContain(reason); expect(x.code, f).toBe(1); expect(readdirSync(data), f).toEqual([]);
    }));
    expect(s.rows()).toEqual(['new@example.com']); expect(s.env()).toBe(before); expect(s.backups()).toEqual([]);
    expect(readFileSync(join(s.dir, 'docker.log'), 'utf8')).not.toMatch(/ stop | up /); // the website never went down
  }, 90_000);

  it('does not let a test server write into the backups of the real one', async () => {
    const s = await make(KEY_B, [], 'https://test.example.com'); // and a server without any database yet
    writeFileSync(join(s.dir, 'copy.glbackup'), sealed);
    const r = await s.restore([recovery, 'RESTORE'], join(s.dir, 'copy.glbackup'));
    expect(r.out).toContain('nothing yet'); expect(r.out).toContain('comes from another web address');
    expect(r.code).toBe(0);
    expect(setupOf(s.file)).toEqual({ address: 'x', publicKey: 'y', on: false, keepDays: 30 });
  }, 60_000);
});

describe('choosing a copy', () => {
  it('has names that say when it was made and which key opens it', () => {
    expect(copyName(new Date('2026-12-27T02:41:12Z'), lockKeysOf(recovery).publicKey)).toBe(`backups/gracelink-20261227-024112-${name}.glbackup`);
    expect(R2.bucket).toBe('gracelink-backups');
  });
});
