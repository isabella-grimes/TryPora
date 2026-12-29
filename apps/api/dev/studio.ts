/** Standalone local sandbox. Serves only the compiled preview and one dedicated SQLite database. */
import { serve } from '@hono/node-server';
import { mkdirSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { NodeDb } from './node-db';
import { studioApi } from '../studio/api';
const root=resolve(import.meta.dirname,'../../..');
const build=join(root,'.trypora/build/dist/server/index.js');
if(!existsSync(build))throw new Error('Run npm run build:sandbox first');
const worker=(await import(build)).default;
mkdirSync(join(root,'.trypora'),{recursive:true});
const db=new NodeDb(join(root,'.trypora/studio.sqlite'),join(root,'apps/api/studio/migrations'));
const portAt=process.argv.indexOf('--port');
const port=Number(portAt>=0?process.argv[portAt+1]:process.env.PORT||4173);
const managed=process.env.SITES_MANAGED_LINUX_CONTAINER==='1';
const keys={TRYPORA_AVIATIONSTACK_KEY:process.env.TRYPORA_AVIATIONSTACK_KEY,
 TRYPORA_DUFFEL_TEST_TOKEN:process.env.TRYPORA_DUFFEL_TEST_TOKEN,TRYPORA_LITEAPI_SANDBOX_KEY:process.env.TRYPORA_LITEAPI_SANDBOX_KEY};
serve({port,hostname:managed?'0.0.0.0':'127.0.0.1',fetch(req) {
 const url=new URL(req.url);
 if(!['localhost','127.0.0.1',...(managed?['terminal.local','0.0.0.0']:[])].includes(url.hostname))return new Response('Invalid host',{status:403});
 if(url.pathname.startsWith('/api/studio/'))return studioApi(req,db,'loopback-demo-user',keys);
 return worker.fetch(req,{});
}},()=>console.log('TryPora local sandbox ready at http://127.0.0.1:'+port));
