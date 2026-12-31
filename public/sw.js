self.addEventListener('install', (e) => {
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (e) => {
  // Jangan cache request Socket.IO atau API agar data lelang selalu real-time
  if (e.request.url.includes('/socket.io/') || e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request));
});
