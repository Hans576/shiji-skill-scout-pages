// Only public, versioned UI assets and the entry document belong here. Never store
// API results, the rotating leaderboard, OCR inputs, user settings or share URLs.
'use strict';
const root = self.registration.scope;
const allowed = root === 'https://hans576.github.io/shiji-skill-scout-pages/' ||
  ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);
const prefix = 'scout-ui:' + root + ':';
const current = prefix + '2';
const isPage = url => url === root || url === root + 'index.html';
// Runtime search data has its own refresh policy and no content hash.
const isAsset = url => url.startsWith(root) && !url.startsWith(root + 'catalog-search-data.js?') &&
  /^[a-z0-9_-]+\.(js|css|png|svg|webp)\?v=[a-z0-9_.-]{1,48}$/i.test(url.slice(root.length));
const storable = res => res?.status === 200 && !res.redirected &&
  !/private|no-store/i.test(res.headers.get('cache-control') || '');

async function rememberFile(cache, url, response) {
  if (!storable(response)) return;
  const type = response.headers.get('content-type') || '';
  const expected = url.includes('.js?') ? /javascript/i : url.includes('.css?') ? /^text\/css/i : /^image\//i;
  if (!expected.test(type)) return;
  await cache.put(url, response);
  return true;
}

async function rememberPage(cache, response, mode = 'live') {
  if (!storable(response) || !/^text\/html/i.test(response.headers.get('content-type') || '')) return;
  const text = await response.clone().text();
  // Do not warm the new cache from a pre-public HTML file still in HTTP cache.
  if (!text.includes('<meta name="scout-release" content="public-1">')) return;
  if (!text.includes('id="scout-app"') || !text.includes('</html>')) return;
  const old = await cache.match(root);
  const previous = old ? await old.text() : '';
  if (old) {
    if (Date.parse(old.headers.get('last-modified')) > Date.parse(response.headers.get('last-modified'))) return;
    if (previous === text) return;
  }
  const urls = new Set();
  for (const match of text.matchAll(/(?:src|href)="(\.\/[a-z0-9_.-]+\?v=[a-z0-9_.-]+)"/gi)) {
    const url = new URL(match[1],root).href;
    if (isAsset(url)) urls.add(url);
  }
  // Activation only reuses the browser cache. A background update stages changed
  // files before replacing the shell, so "refresh to update" works on slow links.
  if (mode !== 'live') {
    const ready = await Promise.all([...urls].map(async url => {
      if (await cache.match(url)) return true;
      const file = mode === 'warm' ? await localCopy(url) :
        await fetch(url, {cache:'force-cache', mode:'same-origin', redirect:'error'});
      return rememberFile(cache, url, file);
    }));
    if (mode === 'update' && !ready.every(Boolean)) return;
  }
  await cache.put(root,response);
  // Keep assets still referenced by the previous document for open tabs.
  for (const key of await cache.keys()) {
    if (!isAsset(key.url) || urls.has(key.url) || previous.includes('./'+key.url.slice(root.length))) continue;
    await cache.delete(key);
  }
  return true;
}

const localCopy = url => fetch(url,{cache:'only-if-cached',mode:'same-origin'}).catch(()=>null);

async function warm() {
  const cache = await caches.open(current);
  if (await cache.match(root)) return;
  let response = await localCopy(root);
  if (!storable(response)) response = await localCopy(root + 'index.html');
  if (response) await rememberPage(cache, response, 'warm');
}

function navigate(event) {
  // Start the real navigation immediately, including on a hard refresh.
  const network = fetch(event.request,{cache:'no-cache'}).then(res=>({res,copy:res.clone()})).catch(()=>null);
  const previous = caches.open(current).then(cache=>cache.match(root)).catch(()=>null);
  const choice = previous.then(async cached=>{
    if (!cached) return network;
    let timer;
    const quick = await Promise.race([network,new Promise(resolve=>{timer=setTimeout(resolve,350)})]);
    clearTimeout(timer);
    return quick && quick.res.status < 500 ? quick : {res:cached, fallback:true};
  });
  event.respondWith(choice.then(result=>result?.res || Response.error()));
  event.waitUntil(Promise.all([network,choice]).then(async ([fresh,served])=>{
    if (!fresh) return;
    const updated = await rememberPage(await caches.open(current), fresh.copy, served.fallback ? 'update' : 'live');
    if (updated && served.fallback && event.resultingClientId) {
      const tab = await self.clients.get(event.resultingClientId);
      tab?.postMessage({type:'scout:update-ready'});
    }
  }).catch(()=>{}));
}

function serveAsset(event) {
  const req = event.request;
  const result = (async()=>{
    const cache = await caches.open(current).catch(()=>null);
    const hit = cache && await cache.match(req).catch(()=>null);
    if (hit) return {res:hit};
    const res = await fetch(req);
    return {res, writing:cache && rememberFile(cache,req.url,res.clone()).catch(()=>{})};
  })();
  event.respondWith(result.then(r=>r.res));
  event.waitUntil(result.then(r=>r.writing).catch(()=>{}));
}

if (allowed && new URL('./',self.location.href).href === root) {
  self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
  self.addEventListener('activate',event=>event.waitUntil((async()=>{
    await self.clients.claim();
    for (const id of await caches.keys()) if (id.startsWith(prefix) && id !== current) await caches.delete(id);
    await warm().catch(()=>{});
  })()));
  self.addEventListener('fetch',event=>{
    const req=event.request;
    if (req.method !== 'GET' || req.headers.has('authorization') || req.headers.has('range')) return;
    if (req.mode === 'navigate' && isPage(req.url.split('#')[0])) navigate(event);
    else if (['script','style','image'].includes(req.destination) && isAsset(req.url)) serveAsset(event);
  });
}
