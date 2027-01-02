/* Genmu Hardened Offline Service Worker (source: apps/web/boot/sw.js) */
const GENMU_SW_CONFIG = /*GENMU_SW_CONFIG*/null;

const SHELL_CACHE = (GENMU_SW_CONFIG && GENMU_SW_CONFIG.shellCache) || 'genmu-shell-dev';
const BANKS_CACHE = (GENMU_SW_CONFIG && GENMU_SW_CONFIG.banksCache) || 'genmu-banks-dev';
const SHELL_URLS = (GENMU_SW_CONFIG && Array.isArray(GENMU_SW_CONFIG.shellUrls)) ? GENMU_SW_CONFIG.shellUrls : [];
const BANK_URLS = (GENMU_SW_CONFIG && Array.isArray(GENMU_SW_CONFIG.bankUrls)) ? GENMU_SW_CONFIG.bankUrls : [];

const ALLOWED_SHELL_PATHS = new Set(SHELL_URLS.map((u) => new URL(u, self.location.href).pathname));
const ALLOWED_BANK_PATHS = new Set(BANK_URLS.map((u) => new URL(u, self.location.href).pathname));
const MANIFEST_PATH = new URL('./banks/manifest.json', self.location.href).pathname;
const INDEX_URL = new URL('./index.html', self.location.href).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, BANKS_CACHE]);
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('genmu-') && !keep.has(k))
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'WARM_BANKS') {
    event.waitUntil((async () => {
      const cache = await caches.open(BANKS_CACHE);
      for (const url of BANK_URLS) {
        const hit = await cache.match(url);
        if (!hit) {
          try {
            const resp = await fetch(url);
            if (resp && resp.ok && resp.type === 'basic') await cache.put(url, resp);
          } catch (_) {}
        }
      }
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. banks/manifest.json: Network-First so bank updates propagate immediately
  if (url.pathname === MANIFEST_PATH) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const fresh = await fetch(req, { cache: 'no-cache' });
        if (fresh && fresh.ok && fresh.type === 'basic') {
          cache.put(req, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (err) {
        const fallback = await cache.match(req);
        if (fallback) return fallback;
        throw err;
      }
    })());
    return;
  }

  // 2. Sample banks: Cache-First scoped to BANKS_CACHE keyed by full URL (including ?v=<sha16>).
  //    Bypass SW cache on __nocache recovery requests so stale caches can never block updates.
  const isBankJson =
    url.pathname !== MANIFEST_PATH &&
    (ALLOWED_BANK_PATHS.has(url.pathname) ||
      (url.pathname.includes('/banks/') &&
        url.pathname.endsWith('.json') &&
        !url.pathname.endsWith('/manifest.json')));
  if (isBankJson) {
    if (url.searchParams.has('__nocache')) {
      event.respondWith(fetch(req, { cache: 'no-store' }));
      return;
    }
    event.respondWith((async () => {
      const cache = await caches.open(BANKS_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      const resp = await fetch(req);
      if (resp && resp.ok && resp.type === 'basic') {
        cache.put(req, resp.clone()).catch(() => {});
      }
      return resp;
    })());
    return;
  }

  // 3. Allowlisted shell assets: Cache-First strictly scoped to SHELL_CACHE
  if (ALLOWED_SHELL_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const ignoreSearch = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
      const cached = await cache.match(req, { ignoreSearch });
      if (cached) return cached;
      const resp = await fetch(req);
      if (resp && resp.ok && resp.type === 'basic') {
        cache.put(req, resp.clone()).catch(() => {});
      }
      return resp;
    })());
    return;
  }

  // 4. Offline navigation fallback only (never cache arbitrary non-allowlisted URLs)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch (err) {
        const cache = await caches.open(SHELL_CACHE);
        const fallback = await cache.match(INDEX_URL);
        if (fallback) return fallback;
        throw err;
      }
    })());
  }
});
