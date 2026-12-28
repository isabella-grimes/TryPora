/** The backup's own process (see job.ts): the job comes in on stdin, the answer goes out as one line of JSON. */
import { setGlobalDispatcher } from 'undici';
import { outbound } from '../outbound';
import { BackupError } from './box';
import { makeBackup } from './job';

let text = '';
for await (const b of process.stdin) text += b;
const { guard, ...job } = JSON.parse(text);
if (guard) setGlobalDispatcher(outbound().agent);
let answer;
try { answer = { ok: true, result: await makeBackup(job) }; } catch (e) {
  if (!(e instanceof BackupError)) console.error(e);
  const code = (e as NodeJS.ErrnoException).code;
  answer = { ok: false, error: e instanceof BackupError ? e.message : code === 'ENOSPC' ? "The server's disk is full" : `The backup stopped with an error (${code || (e as Error).message})` };
}
process.stdout.write(JSON.stringify(answer) + '\n', () => process.exit(0));
