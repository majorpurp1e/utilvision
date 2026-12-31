// build.mjs embeds the exact asset manifest at the top of this file.
const SHELL = 'uv-shell-' + release.id
const ASSETS = 'uv-verified-v2'
const engine = (path) => /^\/(weights|ort)\//.test(path)
const key = (sha) => new URL('/.asset/' + sha, self.location.origin).href

async function verified(path, meta) {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
  if (!response.ok) throw Error('Missing application file')
  const bytes = await response.clone().arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const sha = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
  if (bytes.byteLength !== meta.size || sha !== meta.sha) throw Error('Application update incomplete')
  return response
}

// Preserve offline use across the v2.0 update. Only upgrade an installed Lite reader.
// A failed transfer rejects the update and leaves the existing service worker in control.
async function stageTiny() {
  const cache = await caches.open(ASSETS)
  const saved = (await cache.keys()).map((r) => new URL(r.url).pathname)
  if (!saved.includes('/.asset/' + release.previousLite)) return
  if (!saved.some((p) => p.startsWith('/.checked/lite/') && p.endsWith(release.previousLite))) return
  const path = '/weights/tiny.onnx'
  const file = release.files[path]
  if (!saved.includes('/.asset/' + file.sha)) {
    const response = await verified(path, file)
    await cache.put(key(file.sha), response)
  }
}

async function prepare() {
  const shell = await caches.open(SHELL)
  await Promise.all(
    Object.entries(release.files)
      .filter(([path]) => !engine(path))
      .map(async ([path, meta]) => {
        await shell.put(path, await verified(path, meta))
      })
  )
  await stageTiny()
  await shell.put(
    '/release.json',
    new Response(JSON.stringify(release), { headers: { 'Content-Type': 'application/json' } })
  )
}

self.addEventListener('install', (e) => e.waitUntil(prepare()))
// Only the explicit updater can activate a verified replacement while another tab is open.
// A background check must never reload a camera session or an unsaved photo.
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'activate-release' || e.data.id !== release.id) return
  if (e.source?.type !== 'window' || e.origin !== self.location.origin) return
  if (new URL(e.source.url).pathname !== '/update.html') return
  e.waitUntil(self.skipWaiting())
})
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
