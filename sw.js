// build.mjs embeds the exact asset manifest at the top of this file.
const SHELL = 'uv-shell-' + release.id
const ASSETS = 'uv-verified-v2'
const engine = (path) => /^\/(weights|ort)\//.test(path)
const key = (sha) => new URL('/.asset/' + sha, self.location.origin).href

async function prepare() {
  const shell = await caches.open(SHELL)
  await Promise.all(
    Object.entries(release.files)
      .filter(([path]) => !engine(path))
      .map(async ([path, meta]) => {
        const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
        if (!response.ok) throw Error('Missing application file')
        const bytes = await response.clone().arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const sha = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
        if (sha !== meta.sha) throw Error('Application update incomplete')
        await shell.put(path, response)
      })
  )
  await shell.put(
    '/release.json',
    new Response(JSON.stringify(release), { headers: { 'Content-Type': 'application/json' } })
  )
}

self.addEventListener('install', (e) => e.waitUntil(prepare()))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      await self.clients.claim()
      for (const k of await caches.keys())
        if (k.startsWith('uv-shell-') && k !== SHELL) await caches.delete(k)
    })()
  )
)
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!release.files[path] && path !== '/release.json') return
  event.respondWith(
    (async () => {
      if (engine(path)) {
        const cache = await caches.open(ASSETS)
        const hit = await cache.match(key(release.files[path].sha))
        if (hit) return hit
        if (
          url.searchParams.has('install') ||
          url.searchParams.has('download') ||
          request.mode === 'navigate'
        )
          return fetch(request)
        return new Response('Download required', { status: 503 })
      }
      const shell = await caches.open(SHELL)
      return (await shell.match(path)) || fetch(request)
    })()
  )
})
