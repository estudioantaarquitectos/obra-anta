// ANTA OBRA - Lightweight Service Worker for PWA installability
// Mode: transparent pass-through (zero stale caching; always uses live network for Supabase, Render & Vercel)

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
