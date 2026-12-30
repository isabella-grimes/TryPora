// After npm run build:managed, run node tools/test-festival.mjs to verify the cinematic pages offline.
import { strict as assert } from 'node:assert';
import worker from '../.trypora/managed/dist/server/index.js';

const call=path=>worker.fetch(new Request(new URL(path,'https://example.invalid')), {}, {});
for(const path of ['/','/ar/','/sky/','/ar/sky/']){
 const r=await call(path);
 assert.ok(r.headers.has('content-security-policy'));assert.equal(r.status,200);
 const html=await r.text();
 assert.doesNotMatch(html,/preview-api.js|trypora.example.invalid|data-studio-link/);
 if(path==='/'||path==='/ar/')assert.ok(html.includes('href="'+path+'sky/"'));
 if(!path.endsWith('/sky/'))continue;
 const ar=path.startsWith('/ar/');
 assert.ok(html.includes(ar?'lang="ar" dir="rtl"':'lang="en" dir="ltr"'));
 assert.ok(html.includes('action="'+(ar?'/ar':'')+'/search/"'));
 assert.ok(html.includes(ar?'أطلق الألعاب النارية':'Launch fireworks'));
 const scenes=[...html.matchAll(/data-scene="([^"]+)"[^>]*data-code="([^"]+)"/g)];
 assert.deepEqual(scenes.map(m=>m.slice(1)),[['cappadocia','ASR'],['hoi-an','DAD'],['dubai','DXB']]);
 const images=[...html.matchAll(/<img class="fest-view" src="([^"]+)" alt="[^"]+"/g)];
 assert.equal(new Set(images.map(m=>m[1])).size,3);
 for(const [,url] of images){
   assert.ok(url.startsWith('/_astro/'));
   const image=await call(url);
   assert.equal(image.status,200);
   assert.equal(image.headers.get('content-type'),'image/webp');
   assert.equal(Buffer.from(await image.arrayBuffer()).toString('ascii',8,12),'WEBP');
 }
}
console.log('PASS · English and Arabic Festival Nights pages, search routing, airport mapping and destination artwork');
