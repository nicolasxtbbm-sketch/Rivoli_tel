const CACHE = 'rivoli-historique-2';
const ASSETS = ['./', './index.html', './Points.html', './Lite.html', './styles.css', './app.js?v=historique-2', './workspace.js?v=5', './sections.css?v=10', './github-data.js?v=entete-1', './manifest.webmanifest', './manifest-lite.webmanifest', './en-avant-logo.png', './pocket-watch.png', './campagne-de-france.jpg', './port-de-mer.jpg'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const lite = url.pathname.endsWith('/Points.html') && url.searchParams.get('lite') === '1';
  const key = lite ? './Points.html' : event.request;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(key, copy)));
    }
    return response;
  }).catch(() => caches.match(key).then(cached => cached || caches.match('./index.html'))));
});
