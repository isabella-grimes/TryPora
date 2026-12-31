/** Cloudflare Workers entry point. */
import { WorkersCache } from './platform';
import { createWorker } from './worker';

const cache = new WorkersCache();
export default createWorker(() => cache);
