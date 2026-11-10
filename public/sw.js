/**
 * EduFlow Service Worker
 * Provides offline shell caching and Web Push listener.
 */

const CACHE_NAME = 'eduflow-cache-v1';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/lecturer.html',
  '/student.html',
  '/demo.html',
  '/css/style.css',
  '/js/dsp.js',
  '/js/student.js',
  '/js/lecturer.js',
  '/manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Network first, falling back to cache
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// Web Push Listener
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : { title: 'EduFlow Checkpoint', body: 'Tap to verify presence' };
  
  const options = {
    body: data.body || 'Attendance Check Active - 45s remaining',
    icon: '/docs/assets/eduflow_ui_mockup.jpg',
    badge: '/docs/assets/eduflow_ui_mockup.jpg',
    vibrate: [200, 100, 200, 100, 400],
    data: {
      url: `/student.html?pin=${data.pin || ''}`
    }
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'EduFlow Attendance Check', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.openWindow(event.notification.data ? event.notification.data.url : '/student.html')
  );
});
