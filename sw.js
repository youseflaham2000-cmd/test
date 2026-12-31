// Speichert die App auf dem Gerät, damit sie offline läuft. Bei jeder Änderung VERSION erhöhen.
const VERSION = 'schachtrainer-1';
const FILES = ["./", "index.html", "manifest.webmanifest", "icon-180.png", "icon-512.png", "app.js", "attack.js", "chess.js", "engine-worker.js", "pieces.js", "stockfish.js", "stockfish.wasm", "vision.js", "weights.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('schachtrainer-') && n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
