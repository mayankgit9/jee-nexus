/* JEE NEXUS — service worker (Part H)
 * Offline-first PWA tuned for low-RAM Android devices:
 *  - preCACHED shell (/, /offline.html, icons) → app opens offline
 *  - cache-first for static assets (/_next/static, /pyq exam diagrams)
 *  - NETWORK-FIRST for count-bearing / personalised data (taxonomy, PYQ,
 *    formula cards, paper catalog): v3 stale-while-revalidate served the
 *    pre-canonical taxonomy, so the hero showed 14,673 while the footer /
 *    library showed 13,950. Online, counts now always come from the
 *    network; the cache copy is only an offline fallback.
 *  - stale-while-revalidate for question detail only (no counts in it)
 *  - NEVER caches POSTs (answers go through the localStorage sync queue),
 *    and never caches private/auth endpoints (chat, stats, admin, auth…)
 *  - bounded, trimmed caches so storage stays small
 */
const VERSION = 'jee-nexus-v4'
const SHELL_CACHE = `${VERSION}-shell`
const STATIC_CACHE = `${VERSION}-static`
const DATA_CACHE = `${VERSION}-data`

const SHELL_ASSETS = ['/', '/offline.html', '/manifest.json', '/logo.svg', '/icon-192.png', '/icon-512.png']

// 2026-12-15 bug-hunt fix: the worker 307-redirects /offline.html → /offline
// (Next path normalization), and cache.add all() rejects redirects in some
// browsers → install failed and offline fallback never precached. Precache
// /offline separately with redirect-following, and serve BOTH names from the
// /offline cache entry.
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE)
      await shell.addAll(SHELL_ASSETS).catch(() => {}) // best-effort; /offline handled below
      // follow the 307 to /offline and cache the final response under both keys
      try {
        const res = await fetch('/offline.html', { redirect: 'follow' })
        if (res.ok) {
          await shell.put('/offline', res)
          const clone = await fetch('/offline.html', { redirect: 'follow' })
          if (clone.ok) await shell.put('/offline.html', clone)
        }
      } catch { /* offline fallback already best-effort via addAll */ }
      await self.skipWaiting()
    })()
  )
})

// Count-bearing or personalised GETs: network-first, cache = offline
// fallback only. /api/pyq and /api/formulas also carry per-user progress /
// bookmarks, so serving a cached copy online could show another session's
// state as well as stale totals.
const NETWORK_FIRST_API = [/^\/api\/taxonomy\/?$/, /^\/api\/pyq\/?$/, /^\/api\/formulas\/?$/, /^\/api\/exam\/pyq-papers\/?$/]
// Only these public, non-sensitive GET endpoints may be SWR-cached offline.
const CACHEABLE_API = [/^\/api\/questions\/detail/]

const CACHE_LIMITS = { [STATIC_CACHE]: 300, [DATA_CACHE]: 250 }

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

async function trimCache(name, limit) {
  const cache = await caches.open(name)
  const keys = await cache.keys()
  if (keys.length > limit) {
    // drop the oldest ~10% beyond the limit (FIFO — Map preserves insertion)
    const excess = keys.length - limit
    await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)))
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return // answers/posts never cached here
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return // no third-party caching
  const path = url.pathname

  // navigations: network-first → cached shell → offline page
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && path === '/') { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put('/', copy)).catch(() => {}) }
          return res
        })
        .catch(() => caches.match('/').then((r) => r || caches.match('/offline').then((o) => o || caches.match('/offline.html'))))
    )
    return
  }

  // static build assets + exam diagrams: cache-first
  if (path.startsWith('/_next/static/') || path.startsWith('/pyq/') || /\.(png|jpg|jpeg|svg|webp|woff2?|css|js|ico)$/.test(path)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(STATIC_CACHE).then((c) => c.put(req, copy)).then(() => trimCache(STATIC_CACHE, CACHE_LIMITS[STATIC_CACHE]))
                .catch(() => {})
            }
            return res
          })
      )
    )
    return
  }

  // count-bearing / personalised data: network-first (no-store so the
  // HTTP/edge cache cannot resurrect a stale total either), falling back
  // to the last good copy only when the network request itself fails.
  if (NETWORK_FIRST_API.some((re) => re.test(path))) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        try {
          const res = await fetch(req, { cache: 'no-store' })
          if (res.ok) {
            cache.put(req, res.clone())
            trimCache(DATA_CACHE, CACHE_LIMITS[DATA_CACHE])
          }
          return res
        } catch (err) {
          const cached = await cache.match(req)
          if (cached) return cached
          throw err
        }
      })
    )
    return
  }

  // public question data: stale-while-revalidate
  if (CACHEABLE_API.some((re) => re.test(path))) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const cached = await cache.match(req)
        const network = fetch(req)
          .then((res) => {
            if (res.ok) {
              cache.put(req, res.clone())
              trimCache(DATA_CACHE, CACHE_LIMITS[DATA_CACHE])
            }
            return res
          })
          .catch(() => cached)
        return cached || network
      })
    )
  }
})
