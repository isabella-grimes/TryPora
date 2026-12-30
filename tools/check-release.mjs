import test from 'node:test';
import assert from 'node:assert/strict';
import { issues } from './production-check.mjs';
const pages='name = "trypora-web"\n[[services]]\nbinding = "API"\nservice = "trypora-api"';
const env={SITE_URL:'https://travel.example.org'};
const api={name:'trypora-api',vars:{ENVIRONMENT:'production',PUBLIC_SITE_URL:env.SITE_URL,EMAIL_FROM:'team@example.org'},
  d1_databases:[{binding:'DB',database_name:'trypora',database_id:'26a86ec9-c6ba-4bc0-bbaa-857af30c76e8'}]};
test('independent configuration',()=>assert.deepEqual(issues(api,pages,env),[]));
test('rejects missing database, placeholder domains and unrelated projects',()=>{
  assert.equal(issues({...api,d1_databases:[],vars:{...api.vars,PUBLIC_SITE_URL:'https://trypora.invalid',EMAIL_FROM:'bookings@trypora.invalid'}},pages.replace('trypora-api','other'),env).length,5);
});
test('rejects every demo flag and foreign API base',()=>{
  for(const key of ['PUBLIC_TRYPORA_PREVIEW','PUBLIC_TRYPORA_STUDIO','PUBLIC_TRYPORA_DEMO','PUBLIC_API_BASE'])
    assert.ok(issues(api,pages,{...env,[key]:'1'}).length);
});
