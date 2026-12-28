/** What the admin panel's Backups page and the nightly job call (src/backups.ts) on the self-hosted server. */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import type { BackupEngine, BackupResult, R2Place } from '../../src/backups';
import { keyName, lockKeysOf, newRecoveryKey } from './box';
import { checkPlace, copiesIn, type Job } from './job';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const LIMIT_MS = 60 * 60_000;

interface Options {
  /** the live database */
  file: string;
  dataDir: string;
  encryptionKey: string;
  site: string;
  /** the outbound guard is on (server/outbound.ts) */
  guard: boolean;
  /** local development and tests only: an R2 stand-in instead of Cloudflare */
  devBase?: string;
}

export function backupEngine(o: Options): BackupEngine {
  const tmp = join(o.dataDir, 'backup-tmp');
  rmSync(tmp, { recursive: true, force: true }); // left by a restart in the middle of a backup
  const at = (p: R2Place): R2Place => (o.devBase ? { ...p, base: o.devBase.replace(/\/$/, '') } : p);
  return {
    newRecoveryKey, keysOf: lockKeysOf, keyName,
    check: (p) => checkPlace(at(p)),
    copies: (p) => copiesIn(at(p), AbortSignal.timeout(20_000)),
    run(p, keys, keepDays) {
      const job: Job & { guard: boolean } = { file: o.file, tmp, place: at(p), keys, encryptionKey: o.encryptionKey, site: o.site, keepDays, guard: o.guard };
      return inOwnProcess(job);
    },
  };
}

function inOwnProcess(job: object): Promise<BackupResult> {
  return new Promise((resolve, reject) => {
    // it gets the keys on stdin: they are in no command line and no environment
    const child = spawn(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', '--import', 'tsx', join(import.meta.dirname, 'child.ts')], {
      cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (child.pid) try { setPriority(child.pid, 10); } catch { /* visitors just do not get precedence */ }
    const limit = setTimeout(() => child.kill('SIGKILL'), LIMIT_MS);
    let out = '', err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err = (err + b).slice(-2000); });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(limit);
      if (err) console.error('backup process:', err);
      try {
        const a = JSON.parse(out);
        if (a.ok) resolve(a.result); else reject(new Error(a.error));
      } catch { reject(new Error(signal === 'SIGKILL' ? 'The backup was stopped: it took too long, or the server ran out of memory' : `The backup stopped unexpectedly (${signal || code})`)); }
    });
    child.stdin.on('error', () => {}); // the process ended early: 'close' tells why
    child.stdin.end(JSON.stringify(job));
  });
}
