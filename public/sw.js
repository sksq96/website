// Offline reading for the curated path. The "download for offline" button (app/links/curated.tsx) fills the
// 'offline' cache with each step's audio, text and read-along page; this worker serves them when the network is gone.
// Pages and data: network first, the cache when offline. Audio and built assets: the cache first (they never change),
// with byte ranges cut from the cached file, since the player seeks with Range requests.
const CACHE = 'offline'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

async function ranged(req, res) {
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') || '')
  if (!m) return res
  const buf = await res.arrayBuffer(), start = +m[1], end = m[2] ? +m[2] : buf.byteLength - 1
  return new Response(buf.slice(start, end + 1), { status: 206, headers: { 'content-type': res.headers.get('content-type') || 'audio/mpeg', 'content-range': `bytes ${start}-${end}/${buf.byteLength}`, 'content-length': String(end - start + 1), 'accept-ranges': 'bytes' } })
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url)
  if (req.method !== 'GET') return
  const fixed = url.pathname.startsWith('/_next/static/') || url.hostname.endsWith('blob.vercel-storage.com') || url.hostname.endsWith('gstatic.com') || url.hostname === 'fonts.googleapis.com'
  e.respondWith((async () => {
    const cache = await caches.open(CACHE)
    if (fixed) {
      const hit = await cache.match(req.url)
      if (hit) return ranged(req, hit)
      const res = await fetch(req)
      if (res.ok && res.status === 200 && url.pathname.startsWith('/_next/static/')) cache.put(req.url, res.clone())
      return res
    }
    try { return await fetch(req) } catch (err) {
      const hit = (await cache.match(req.url)) || (req.mode === 'navigate' && (await cache.match(url.origin + url.pathname)))
      if (hit) return hit
      throw err
    }
  })())
})
