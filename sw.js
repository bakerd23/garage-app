// Offline support: cache the app shell; AI calls always go to the network.
const VERSION = 'garage-v10';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/core.js', 'js/db.js', 'js/ai.js', 'js/util.js', 'js/md.js', 'js/forscan.js', 'js/forscan-view.js', 'js/obd.js', 'js/live.js',
  'js/dtc.js', 'js/vin.js', 'js/dsp.js', 'js/sound.js', 'js/ask.js', 'js/manuals.js', 'js/workbench.js', 'js/job.js', 'js/snap.js', 'js/catalog.js', 'js/memory.js', 'js/memory-view.js', 'js/tour.js', 'js/guide.js', 'js/schedules.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.hostname === 'api.anthropic.com') return;
  const sameOrigin = u.origin === location.origin, font = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (!sameOrigin && !font) return;
  // network first (so updates arrive), falling back to cache when offline
  e.respondWith(fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
