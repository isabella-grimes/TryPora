import { D1Db } from '../src/platform';
import { studioApi, sync } from './api';
import type { Keys } from './feeds';

export interface StudioEnv extends Keys { DB:D1Database }
type Asset = [string,string,boolean];
// Injected at build time from the preview build only. No backend source, environment or database files.
declare const TRYPORA_ASSETS:Record<string,Asset>;
export function asset(req:Request,files:Record<string,Asset>):Response{
  const p=new URL(req.url).pathname;
  if(!['GET','HEAD'].includes(req.method)||p.startsWith('/api/'))return new Response('Unavailable',{status:404});
  const path=p.endsWith('/')?p+'index.html':p;
  const file=files[path]||files[path+'/index.html'];
  if(!file)return new Response('Not found',{status:404});
  const [mime,encoded,compressed]=file;
  const headers={
    'content-type':mime,'cache-control':p.startsWith('/_astro/')?'public, max-age=31536000, immutable':'private, no-cache',
    'x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow'
  };
  if(req.method==='HEAD')return new Response(null,{headers});
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  return new Response(compressed?new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip')):bytes,{headers});
}
export default {
  fetch(req:Request,env:StudioEnv){
    const pathname=new URL(req.url).pathname;
    if(pathname.startsWith('/api/studio/')){
      // Trusted only behind private Sites dispatch. No query or client user ID fallback.
      return studioApi(req,new D1Db(env.DB),req.headers.get('oai-authenticated-user-id'),env);
    }
    return asset(req,TRYPORA_ASSETS);
  },
  async scheduled(_event:ScheduledController,env:StudioEnv) {
    const db=new D1Db(env.DB);
    const rows=await db.all<{owner:string}>('SELECT owner FROM tp_workspaces ORDER BY updated LIMIT 20');
    for(const row of rows)await sync(db,row.owner,Date.now(),env);
  }
};
