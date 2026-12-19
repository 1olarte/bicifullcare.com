/* Bicifull Care private app: service worker.
   Caches only the small app shell. Photos and videos (batch*, video, cert-media, images/gallery…)
   are NEVER cached here: they always come from the network. */
const VERSION = 'bfc-app-v11';
const SHELL = ['/app/', '/app/index.html', '/app/manifest.webmanifest', '/images/icon-192.png', '/images/icon-512.png', '/images/logo.png', '/app/report.js', '/admin/jspdf.umd.min.js', '/app/cloud.js', '/app/vendor/supabase.js', '/app/calendar.js', '/app/publish.js', '/app/ai.js', '/app/insta.js', '/app/mute.js', '/app/services.js', '/app/bikes.js'];
const DATA = ['/portfolio-manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bfc-app-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;               // fonts etc.: browser default
  const p = url.pathname;
  const isShell = SHELL.includes(p) || p === '/app';
  const isData = DATA.includes(p);
  if (!isShell && !isData) return;                          // media and everything else: network only, never cached
  // Network first so updates show up; cache as offline fallback.
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => {   // always ask GitHub Pages for the latest version
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('/app/index.html')))
  );
});
