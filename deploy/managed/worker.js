// Entry point for the managed TryPora deployment only. The trusted Sites gateway
// supplies signed-in identity. Do not use this entry point behind an arbitrary proxy.
import { createWorker } from '../../apps/api/src/worker.ts';
import { MemoryCache } from '../../apps/api/src/platform.ts';
import accounts from './accounts.json';

// Managed Workers cannot access the default edge cache. Keep temporary provider
// data inside the request. Persistent search IDs and checkout offers use D1.
const api = createWorker(() => new MemoryCache());

const error = (message,status=403) => Response.json({error:message},{status,headers:{'Cache-Control':'no-store'}});
const setup = '/api/admin/setup';
const webhook = '/api/payments/stripe/webhook';
const ready = new WeakMap();
async function initialize(db) {
  const done = await db.prepare("SELECT value FROM settings WHERE key='_tp_managed_v1'").first();
  if (done) return;
  // The D1 batch is atomic. No passwords, synthetic users, orders or provider keys are seeded.
  const setting = (key,value) => db.prepare('INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES(?,?,?)')
    .bind(key,JSON.stringify(value),Date.now());
  await db.batch([
    ...accounts.map(a=>db.prepare('INSERT OR IGNORE INTO accounts(code,name,type,system,created_at) VALUES(?,?,?,?,0)').bind(a.code,a.name,a.type,a.system)),
    setting('_sell_setup',JSON.stringify({enabled:false,checkout:{mode:'pay'},invoices:{prefix:'TP',creditPrefix:'TPCN'}})),
    setting('_require_two_step','1'),setting('_tp_managed_v1','1')
  ]);
}
function ensure(db) {
  if(!ready.has(db)) ready.set(db,initialize(db).catch(e=>{ready.delete(db);throw e}));
  return ready.get(db);
}
function asset(request,path,closed) {
  if(!['GET','HEAD'].includes(request.method))return error('Method not allowed',405);
  const normalized=path.endsWith('/')?path+'index.html':path;
  const key=Object.hasOwn(TP_ASSETS,normalized)?normalized:normalized+'/index.html';
  const found=Object.hasOwn(TP_ASSETS,key);
  const [mime,encoded,zipped]=TP_ASSETS[found?key:'/404.html'];
  const headers=new Headers({'content-type':mime,'cache-control':'private, no-cache','referrer-policy':'no-referrer'});
  for (const [prefix,rules] of TP_HEADERS) {
    if (!key.startsWith(prefix)) continue;
    for (const [name,value] of rules) value===null?headers.delete(name):headers.set(name,value);
  }
  if (closed) headers.set('X-Robots-Tag','noindex, nofollow');
  let body=null;
  if(request.method!=='HEAD'){
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    body=zipped?new Response(bytes).body.pipeThrough(new DecompressionStream('gzip')):bytes;
  }
  return new Response(body,{status:found?200:404,headers});
}
function owner(req,env){
  return !!env.TRYPORA_OWNER_EMAIL && !!req.headers.get('oai-authenticated-user-id') &&
    req.headers.get('oai-authenticated-user-email')?.trim().toLowerCase()===env.TRYPORA_OWNER_EMAIL.toLowerCase();
}
export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url), path=url.pathname, admin=path==='/admin'||path.startsWith('/admin/')||path.startsWith('/api/admin/');
    const closed=env.TRYPORA_COMMERCE!=='open';
    if(admin&&!owner(request,env))return error('Sign in as the TryPora site owner.');
    if(!path.startsWith('/api/'))return asset(request,path,closed);
    if(!env.DB || !env.ENCRYPTION_KEY || !env.IP_HASH_SALT || env.ENVIRONMENT!=='production')return error('Server setup incomplete',503);
    if(path.startsWith('/api/studio/'))return error('Not found',404);
    if(path.startsWith('/api/checkout/') && (closed || url.origin!==env.PUBLIC_SITE_URL))return error('Checkout has not been released.',503);
    if(path===webhook && url.origin!==env.PUBLIC_SITE_URL)return error('Use the configured webhook domain',403);
    if(path===setup && request.method==='POST'){
      if(!env.SETUP_TOKEN || request.headers.get('origin')!==url.origin ||
         !/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return error('Owner setup requires a same-origin request');
      const data=await request.json().catch(()=>null);
      if(typeof data?.password!=='string'||data.password.length>200||typeof data.email!=='string'||data.email.toLowerCase()!==env.TRYPORA_OWNER_EMAIL.toLowerCase())return error('Use your verified site owner email.',400);
      // A second, application-level login and authenticator enrollment follow setup.
      // Never send the deployment secret to the browser.
      request=new Request(url.href,{method:'POST',headers:{origin:url.origin,'content-type':'application/json'},
        body:JSON.stringify({email:env.TRYPORA_OWNER_EMAIL,password:data.password,setupToken:env.SETUP_TOKEN})});
    }
    await ensure(env.DB);
    const resp=await api.fetch(request,env,ctx);
    if(path===setup && request.method==='GET' && resp.ok){
      const data=await resp.json();
      return Response.json({...data,...(data.needsSetup?{verifiedSetupEmail:env.TRYPORA_OWNER_EMAIL}:{})},{headers:{'Cache-Control':'no-store'}});
    }
    return resp;
  },
  async scheduled(event,env,ctx) {
    await ensure(env.DB);
    return api.scheduled(event,env,ctx);
  }
};
