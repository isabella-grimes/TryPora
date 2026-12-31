// Offline tests against the final Worker bundle, with an ephemeral DB, dummy secrets and no network.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { randomBytes, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { codeAt } from '../apps/api/src/two-step.ts';
import worker from '../.trypora/managed/dist/server/index.js';
const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync('.trypora/managed/drizzle/0001_ota.sql','utf8'));
const DB = {
  prepare(text) {
    const st=sql.prepare(text);
    let args=[];
    return { bind(...values){args=values; return this;},first(){return st.get(...args)??null;},
      all(){return {results:st.all(...args)}},run(){return {meta:st.run(...args)}} };
  },
  batch(statements){
    sql.exec('BEGIN');
    try{const data=statements.map(x=>x.run());sql.exec('COMMIT');return data;}
    catch(e){sql.exec('ROLLBACK');throw e;}
  }
};
const tasks=[],ctx={waitUntil:task=>tasks.push(task)};
const origin='https://trypora.com',email='owner@example.org',password=randomBytes(20).toString('hex');
const env={DB,TRYPORA_OWNER_EMAIL:email,TRYPORA_COMMERCE:'closed',ENVIRONMENT:'production',PUBLIC_SITE_URL:origin,
 ENCRYPTION_KEY:randomBytes(32).toString('base64'),IP_HASH_SALT:crypto.randomUUID(),SETUP_TOKEN:crypto.randomUUID()};
const auth={'oai-authenticated-user-id':'sample-owner','oai-authenticated-user-email':email,origin,'content-type':'application/json'};
const call=(path,method='GET',data,headers=auth)=>worker.fetch(new Request(origin+path,{method,headers,body:JSON.stringify(data)}),env,ctx);
const send=async(path,method,data,status=200,headers=auth)=>{
 const res=await call('/api/admin/'+path,method,data,headers);
 assert.equal(res.status,status,method+' '+path+' returned '+res.status);
 return res.json();
};
// Node does not provide the edge Cache API used by the search engine.
const cache=new Map();
globalThis.caches={default:{
 async match(key){return cache.get(key)?.clone()},
 async put(key,response){cache.set(key,response.clone())}
}};
let outbound=0;
globalThis.fetch=()=>{outbound++;throw Error('No network')};
assert.equal((await call('/admin/','GET',undefined,{})).status,403);
assert.equal((await call('/admin/')).status,200);
for(const path of ['/','/ar/','/search/','/admin/']){
 const r=await call(path);
 assert.ok(r.headers.has('content-security-policy'));assert.equal(r.status,200);
 assert.doesNotMatch(await r.text(),/preview-api.js|trypora.example.invalid|data-studio-link/);
}
for(const path of ['/','/sky/','/search/','/ar/','/ar/sky/','/ar/search/']){
 const page=await call(path);
 assert.equal(page.status,200);
 assert.match(page.headers.get('permissions-policy'),/microphone=\(self\)/);
 assert.match(await page.text(),/data-voice-ask/);
}
for(const path of ['/admin/','/booking/','/checkout/','/ar/checkout/','/partner-widget/']){
 const page=await call(path);
 assert.match(page.headers.get('permissions-policy'),/microphone=\(\)/);
 assert.doesNotMatch(await page.text(),/data-voice-ask/);
}
assert.equal((await call('/design/preview-api.js')).status,404);
assert.equal((await call('/api/checkout/book','POST',{})).status,503);
assert.equal((await call('/api/payments/stripe/webhook','POST',{})).status,503);
assert.equal((await send('setup','GET')).verifiedSetupEmail,email);
const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
const after=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
for(const query of [
 {category:'flights',origin:'JED',destination:'DAC',tripType:'oneway',cabin:'economy',adults:2},
 {category:'hotels',location:'Dubai',destination:'DXB',returnDate:after,adults:2,rooms:1,roomGuests:[{adults:2,children:[]}]},
]){
 const search=await call('/api/search','POST',{...query,locale:'en',currency:'SAR',departDate:tomorrow});
 assert.equal(search.status,200);
 const result=await search.json();
 assert.deepEqual(result.offers,[],'No invented availability when the suppliers are off');
}
assert.equal(sql.prepare('select count(*) as n from accounts').get().n,15);
assert.equal(sql.prepare('select count(*) as n from connectors where enabled=0').get().n,5);
await send('setup','POST',{email,password},403,{...auth,origin:'https://elsewhere.example'});
await send('setup','POST',{email:'other@example.org',password},400);
await send('setup','POST',{email:42,password},400);
await send('setup','POST',{email,password});
await send('setup','POST',{email,password},409);
const login=await call('/api/admin/login','POST',{email,password});
assert.equal(login.status,200);
auth.cookie=login.headers.get('set-cookie').split(';')[0];
auth['x-csrf-token']=(await login.json()).csrfToken;
await send('payments','GET',undefined,403);
const start=await send('me/two-step/start','POST',{password});
const proof=await codeAt(start.secret,Math.floor(Date.now()/30000));
assert.equal((await send('me/two-step/confirm','POST',{code:proof})).recovery_codes.length,10);
const suppliers=(await send('connectors','GET')).connectors;
assert.equal(suppliers.length,5);
for(const c of suppliers){
 const name=c.definition.secrets[0],value=crypto.randomUUID();
 const saved=await send('connectors/'+c.id+'/secrets/'+name,'PUT',{value});
 assert.ok(!JSON.stringify(saved).includes(value));
 const row=sql.prepare('SELECT ciphertext FROM secrets WHERE connector_id=?').get(c.id);
 assert.ok(row.ciphertext.startsWith('v1:')&&!row.ciphertext.includes(value));
}
const secretKey='rk_test_'+randomBytes(16).toString('hex'),webhookSecret='whsec_'+randomBytes(16).toString('hex');
await send('payments/stripe','PUT',{secretKey,webhookSecret:'invalid'},400);
assert.equal((await send('payments','GET')).stripe.secretKey,null);
await send('payments/stripe','PUT',{secretKey,webhookSecret});
const payments=await send('payments','GET');
assert.equal(payments.stripe.mode,'test');assert.equal(payments.commerceLocked,true);
assert.ok(!JSON.stringify(payments).includes(secretKey)&&!JSON.stringify(payments).includes(webhookSecret));
assert.equal(payments.webhookUrl,origin+'/api/payments/stripe/webhook');
const signed=async(livemode)=>{
 const data={id:'evt_local',type:'checkout.session.expired',data:{object:{}},livemode};
 const t=Math.floor(Date.now()/1000);
 const sig=createHmac('sha256',webhookSecret).update(t+'.'+JSON.stringify(data)).digest('hex');
 return call('/api/payments/stripe/webhook','POST',data,{'stripe-signature':'t='+t+',v1='+sig});
};
assert.equal((await call('/api/payments/stripe/webhook','POST',{})).status,400);
assert.equal((await signed(true)).status,400);
assert.equal((await signed(false)).status,200);
assert.equal((await (await signed(false)).json()).duplicate,true);
assert.ok((await send('payments','GET')).lastDelivery);
const sale=(await send('selling','GET')).setup;
assert.equal(sale.enabled,false);assert.equal(sale.invoices.prefix,'TP');
await send('selling','PUT',{...sale,enabled:true},409);
await Promise.all(tasks);
assert.equal(outbound,0);
console.log('PASS · private owner setup, login, 2FA, five supplier slots, encrypted storage, Stripe signatures, duplicate and mode controls, checkout lock');
