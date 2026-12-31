// build.mjs embeds the exact asset manifest at the top of this file.
const SHELL = 'uv-shell-' + release.id
const ASSETS = 'uv-verified-v2'
const engine = (path) => /^\/(weights|ort|gpu)\//.test(path)
const key = (sha) => new URL('/.asset/' + sha, self.location.origin).href

async function matches(response, meta) {
  const bytes = await response.clone().arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const sha = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
  return bytes.byteLength === meta.size && sha === meta.sha
}

async function verified(path, meta) {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
  if (!response.ok) throw Error('Missing application file')
  if (!(await matches(response, meta))) throw Error('Application update incomplete')
  return response
}

// Upgrade only readers that passed the old on-device check. A failed transfer
// rejects installation and leaves the current shell and verified files usable.
async function stageReaders() {
  const cache = await caches.open(ASSETS)
  const saved = (await cache.keys()).map((request) => new URL(request.url).pathname)
  const wanted = new Set()
  for (const [model, sha] of Object.entries(release.previous.readers)) {
    if (!saved.includes('/.asset/' + sha)) continue
    if (!saved.some((p) => p.startsWith('/.checked/' + model + '/') && p.endsWith(sha))) continue
    wanted.add(release.graphs[model === 'lite' ? 'tiny' : model])
  }
  if (!wanted.size) return
  wanted.add(release.graphs.display)
  for (const [path, file] of Object.entries(release.files)) {
    if (!path.startsWith('/ort/') && !wanted.has(path)) continue
    const existing = await cache.match(key(file.sha))
    if (existing && await matches(existing, file)) continue
    await cache.put(key(file.sha), await verified(path, file))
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
  await stageReaders()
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
