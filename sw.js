// Offline support. The app shell is kept as one matching set per VERSION and served from the phone first, so the app opens
// at once with no signal or a bad one. A new VERSION is fetched in the background and used the next time the app opens.
// Everything else (AI, sync, manuals) always goes to the network.
// Bump VERSION (and APP_VERSION in js/app.js) whenever a file in SHELL changes; tests/unit/shell.test.js checks SHELL_HASH.
const VERSION = 'garage-v19';
const SHELL_HASH = '30189d903902';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/core.js', 'js/db.js', 'js/ai.js', 'js/util.js', 'js/md.js', 'js/forscan.js', 'js/forscan-view.js', 'js/obd.js', 'js/live.js',
  'js/dtc.js', 'js/vin.js', 'js/dsp.js', 'js/sound.js', 'js/ask.js', 'js/manuals.js', 'js/shopmanual.js', 'js/share.js', 'js/verify.js', 'js/workbench.js', 'js/job.js', 'js/snap.js', 'js/catalog.js', 'js/memory.js', 'js/memory-view.js', 'js/tour.js', 'js/guide.js', 'js/schedules.js', 'js/sync.js', 'js/setup.js',
  'vendor/pdfjs/pdf.min.js', 'vendor/pdfjs/pdf.worker.min.js'];
const FONTS = 'garage-fonts', KEEP = [VERSION, FONTS, 'garage-setup']; // garage-setup: see js/setup.js
// reload: past the browser's own cache, which could still hold files of the previous version
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open(FONTS).then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok || n.type === 'opaque') c.put(e.request, n.clone()); return n; }))).catch(() => Response.error()));
    return;
  }
  if (u.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)
    .catch(() => e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
