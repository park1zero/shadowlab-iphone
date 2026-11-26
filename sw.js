const VERSION = 'ec42f0519c557fd5';
const PREFIX = 'shadowlab:' + self.registration.scope + ':';
const CACHE = PREFIX + VERSION;
const FILES = ['./index.html','./styles.css','./lesson-audio.json','./app.mjs','./core.mjs','./media.mjs','./content.json','./plan.json','./manifest.json','./icon-192.png','./icon-512.png','./content-template.json'];
const url = name => new URL(name, self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(name => new Request(url(name),{cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', event => {if(event.data?.type === 'SKIP_WAITING') self.skipWaiting();});
self.addEventListener('fetch', event => {
  if(event.request.method !== 'GET') return;
  const requested = new URL(event.request.url);
  if(!requested.href.startsWith(self.registration.scope)) return;
  if(event.request.mode === 'navigate' && ![new URL(self.registration.scope).pathname,new URL(url('./index.html')).pathname].includes(requested.pathname)) return;
  const key = event.request.mode === 'navigate' ? url('./index.html') : requested.origin + requested.pathname;
  if(!FILES.some(name => url(name) === key)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(key);
    if(cached) return cached;
    try {const response=await fetch(event.request);return response;}
    catch {return new Response('오프라인 파일을 찾지 못했습니다. 인터넷 연결 후 앱을 다시 열어주세요.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});}
  }));
});
