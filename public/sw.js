const CACHE_NAME = 'hands-pwa-v3';
const CORE_ASSETS = [
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './assets/fonts/PerfectDOSVGA437.ttf',
  './assets/sprites/pixel_sky.png',
  './assets/sprites/left_hand_front.png',
  './assets/sprites/left_hand_back.png',
  './assets/sprites/right_hand_front.png',
  './assets/sprites/right_hand_back.png',
  './assets/audio/bgm_boss.mp3',
  './assets/audio/sfx_clap.mp3',
  './assets/audio/sfx_hit_bright.mp3',
  './assets/audio/sfx_whip.mp3',
  './assets/audio/sfx_dodge.mp3',
  './assets/audio/sfx_perfect.mp3',
  './assets/audio/sfx_miss.mp3',
  './assets/audio/sfx_wow.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigations & JS/CSS bundles so deploys update immediately
  if (event.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request)),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        }),
    ),
  );
});
