// 오프라인용 서비스 워커
// 앱을 고쳐서 다시 올릴 때는 VERSION을 올려 주세요 (js/version.js 와 같은 값).
const VERSION = '2.0.11';
const CACHE = 'souko-' + VERSION;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/admin.js',
  'js/app.js',
  'js/auth.js',
  'js/backup.js',
  'js/core.js',
  'js/db.js',
  'js/fb.js',
  'js/firebase-config.js',
  'js/i18n.js',
  'js/icons.js',
  'js/main.js',
  'js/pages.js',
  'js/photo.js',
  'js/stock.js',
  'js/util.js',
  'js/version.js',
  'icons/icon.svg',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];
// Firebase 프로그램 (js/fb.js와 같은 버전). 인터넷 없이 앱을 열 수 있도록 같이 저장
const SDK = [
  'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll([...ASSETS, ...SDK].map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('souko-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase 프로그램: 저장해 둔 것을 씀 (데이터 통신은 건드리지 않음)
  if (SDK.includes(url.origin + url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(url.origin + url.pathname, { ignoreVary: true });
      return hit || fetch(req);
    })());
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/test-files/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const page = await cache.match('index.html');
      if (page) return page;
    }
    return fetch(req);
  })());
});
