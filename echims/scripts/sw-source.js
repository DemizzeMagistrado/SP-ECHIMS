/* Workbox-build injects the public-asset manifest; private data stays in owner-scoped IndexedDB. */
const assets = self.__WB_MANIFEST;
const CACHE = 'echims-public-__BUILD__';
const urls = new Set(assets.map(x => new URL(x.url, self.location.origin).pathname));
self.addEventListener('install', event => {
 event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Required assets must all succeed; report the exact failed URL.
  let cursor = 0;
  await Promise.all(Array.from({length: 4}, async () => {
   while (cursor < assets.length) {
    const asset = assets[cursor++];
    const response = await fetch(asset.url, {cache: 'reload'});
    // A missing chunk can come back as an HTML page with HTTP 200; never cache that under a script or style URL.
    const html = (response.headers.get('content-type') || '').includes('text/html') && /\.(js|css|woff2?|png|svg|ico|json|webmanifest)$/.test(new URL(asset.url, self.location.origin).pathname);
    if (!response.ok || response.redirected || html) throw new Error(`Offline preparation failed: ${asset.url} (HTTP ${response.status}${html ? ', HTML instead of the asset' : ''})`);
    await cache.put(asset.url, response);
   }
  }));
 })());
 // Do not skipWaiting: keep an open form on its current application version.
});
self.addEventListener('message', event => {
 if(event.data?.type!=='ECHIMS_ACTIVATE_UPDATE')return;
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  if(windows.some(client=>client.id!==event.source?.id)){
   event.source?.postMessage({type:'ECHIMS_UPDATE_BLOCKED',message:'Close other eCHIMS tabs/windows, save this form as a draft, then retry the update.'});return;
  }
  await self.skipWaiting();
 })());
});
self.addEventListener('activate', event => {
 event.waitUntil((async()=>{for(const name of await caches.keys())if(name.startsWith('echims-public-')&&name!==CACHE)await caches.delete(name);await self.clients.claim()})());
});
self.addEventListener('fetch', event => {
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin)return;
 // No API caching, mutation replay, authentication caching, or RSC response caching.
 if(url.pathname.startsWith('/api/')||request.headers.get('RSC')==='1'||url.searchParams.has('_rsc'))return;
 // Guardian profiles are online-only and must never open the worker offline shell.
 if(url.pathname==='/guardian'||url.pathname.startsWith('/guardian/')){
  event.respondWith(fetch(request).catch(()=>new Response('Guardian access requires an internet connection. Reconnect, then reload this page.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})));return;
 }

 if(urls.has(url.pathname)&&url.pathname!=='/offline'){
  event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(url.pathname))||fetch(request)));return;
 }
 if(request.mode==='navigate')event.respondWith((async()=>{
  if(url.pathname==='/offline')return (await caches.open(CACHE)).match('/offline').then(r=>r||fetch(request));
  try{return await fetch(request)}catch{
   // A document redirect keeps Next's /offline tree consistent with the address bar.
   const fallback = new URL('/offline', self.location.origin);
   fallback.searchParams.set('path', url.pathname + url.search);
   return Response.redirect(fallback.href, 302);
  }
 })());
});
