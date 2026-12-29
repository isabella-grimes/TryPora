// Public assets only. Never persist a user page, a request with a query or an API response.
const CACHE='trypora-static-v1';
const safe=['/brand/favicon-192.png','/brand/studio-512.png','/brand/wordmark-gold.webp','/offline-studio.html'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(safe)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('trypora-static-')&&name!==CACHE)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const req=e.request,u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;
  if(req.mode==='navigate'&&/^\/(ar\/)?(studio\/?)?$/.test(u.pathname)){
    e.respondWith(fetch(req).catch(()=>caches.match('/offline-studio.html')));return;
  }
  if(safe.includes(u.pathname)&&!u.search)e.respondWith(caches.match(req).then(hit=>hit||fetch(req)));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(clients.openWindow('/studio/#alerts'));
});
