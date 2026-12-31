import { detectorFor } from './graphs.js'

const CACHE = 'uv-verified-v2'
const engine = (path) => /^\/(ort|weights|gpu)\//.test(path)
const key = (file) => location.origin + '/.asset/' + file.sha
export const profiles = ['tiny', 'full', 'flash']
let release
export const formatSize = (n) => (n / (1024 * 1024)).toFixed(2) + ' MiB'
export const version = () => release.id

function watchUpdates(reg) {
  const notice = document.getElementById('newVersion')
  const show = () => { notice.hidden = false }
  const watch = () => {
    if (reg.waiting) show()
    const next = reg.installing
    next?.addEventListener('statechange', () => {
      if (next.state === 'installed') show()
    })
  }
  const check = () => {
    if (navigator.onLine && !reg.installing) reg.update().catch(() => {})
  }
  reg.addEventListener('updatefound', watch)
  navigator.serviceWorker.addEventListener('controllerchange', show)
  window.addEventListener('online', check)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) check()
  })
  watch()
  check()
}

export async function connect() {
  if (!navigator.serviceWorker || !window.isSecureContext || !window.caches)
    throw Error('Open this site over HTTPS in a browser with offline storage enabled.')
  let reg = await navigator.serviceWorker.getRegistration('/')
  if (!reg?.active) reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        navigator.serviceWorker.removeEventListener('controllerchange', done)
        resolve()
      }
      const timer = setTimeout(
        () => reject(Error('Could not save the app. Check storage and reconnect to retry.')),
        60000
      )
      navigator.serviceWorker.addEventListener('controllerchange', done)
      if (navigator.serviceWorker.controller) done()
      reg.installing?.addEventListener('statechange', (e) => {
        if (e.target.state === 'redundant' && !navigator.serviceWorker.controller) {
          doneWithError()
        }
      })
      function doneWithError() {
        clearTimeout(timer)
        navigator.serviceWorker.removeEventListener('controllerchange', done)
        reject(Error('Offline setup failed. Reconnect and reload to repair.'))
      }
    })
  }
  watchUpdates(reg)
  const r = await fetch('/release.json')
  if (!r.ok) throw Error('Missing release manifest')
  release = await r.json()
  // Validate every installed reader once per visit without downloading missing bytes.
  const cache = await caches.open(CACHE)
  for (const [path, file] of Object.entries(release.files)) {
    if (!engine(path)) continue
    const hit = await cache.match(key(file))
    if (hit && (await checksum(await hit.blob())) !== file.sha) await cache.delete(key(file))
  }
  return status()
}

function required(model) {
  return Object.entries(release.files).filter(
    ([path]) =>
      path.startsWith('/ort/') || path === release.graphs[detectorFor(model)] || path === release.graphs[model]
  )
}
// GPU resources are optional. A missing or incomplete add-on must never
// invalidate a verified installation of the reduced WASM reader.
function gpuFiles(model) {
  if (model === 'flash') return []
  return Object.entries(release.files).filter(([path]) =>
    path.startsWith('/gpu/') && (!path.endsWith('.bin') ||
      path === '/gpu/display.bin' || path === '/gpu/' + model + '.bin')
  )
}
async function checksum(blob) {
  const buffer = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(buffer), (v) => v.toString(16).padStart(2, '0')).join('')
}
function proof(model) {
  const code = ['pipeline', 'pixels', 'graphs', 'engine', 'acceleration', 'execution', 'inference.worker']
    .map((k) => release.files['/src/' + k + '.js'].sha)
  return (
    location.origin +
    '/.checked/' +
    model +
    '/' +
    [...code, ...required(model).map(([, file]) => file.sha)].join('-')
  )
}
export async function confirm(model) {
  const cache = await caches.open(CACHE)
  await cache.put(proof(model), new Response('ok'))
  // Retire the previous version only after a real local scan has succeeded.
  const { readers, shared } = release.previous
  if (readers[model]) await cache.delete(key({ sha: readers[model] }))
  if (model === 'tiny') await cache.delete(key({ sha: readers.lite }))
  const remaining = new Set((await cache.keys()).map((r) => r.url))
  if (!Object.values(readers).some((sha) => remaining.has(key({ sha })))) {
    for (const sha of shared) await cache.delete(key({ sha }))
  }
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    const oldProof = model === 'tiny' && path.startsWith('/.checked/lite/')
    const staleProof = path.startsWith('/.checked/' + model + '/') && request.url !== proof(model)
    if (oldProof || staleProof) await cache.delete(request)
  }
}
export async function status() {
  const cache = await caches.open(CACHE)
  const saved = new Set((await cache.keys()).map((k) => k.url))
  const shell = await caches.open('uv-shell-' + release.id)
  const onDisk = new Set((await shell.keys()).map((k) => new URL(k.url).pathname))
  const missingShell = Object.entries(release.files).filter(
    ([path]) => !engine(path) && !onDisk.has(path)
  )
  const info = {}
  for (const profile of profiles) {
    const missing = required(profile).filter(([, file]) => !saved.has(key(file)))
    const bytes = missing.concat(missingShell).reduce((n, [, file]) => n + file.size, 0)
    const reader = release.files[release.graphs[profile]]
    const checked = saved.has(proof(profile))
    const ready = !bytes && checked
    const gpu = gpuFiles(profile)
    const gpuBytes = gpu.reduce((n, [, f]) => n + (saved.has(key(f)) ? 0 : f.size), 0)
    const hasGPU = gpu.some(([, f]) => saved.has(key(f)))
    info[profile] = { bytes, ready, partial: !ready && (checked || saved.has(key(reader))), gpuBytes, hasGPU }
  }
  return info
}

export async function prepare(model, onProgress, signal, gpu = false) {
  const cache = await caches.open(CACHE)
  const missing = []
  for (const [path, file] of (gpu ? gpuFiles(model) : required(model))) {
    const hit = await cache.match(key(file))
    if (hit && (await checksum(await hit.blob())) === file.sha) continue
    if (hit) await cache.delete(key(file))
    missing.push([path, file])
  }
  const total = missing.reduce((n, [, v]) => n + v.size, 0)
  const estimate = await navigator.storage?.estimate?.().catch(() => null)
  if (estimate && total > estimate.quota - estimate.usage)
    throw new DOMException('Insufficient space', 'QuotaExceededError')
  let done = 0
  for (const [path, file] of missing) {
    signal.throwIfAborted()
    onProgress(done, total, path)
    const response = await fetch(path + '?install=' + release.id, { cache: 'no-store', signal })
    if (!response.ok || !response.body) throw Error('Could not load the model. Reconnect and retry.')
    const reader = response.body.getReader(),
      chunks = []
    let length = 0
    for (;;) {
      const { done: finished, value } = await reader.read()
      if (finished) break
      length += value.length
      if (length > file.size) throw Error('Unexpected file size. Reload to update.')
      chunks.push(value)
      onProgress(done + length, total, path)
    }
    const blob = new Blob(chunks, {
      type: response.headers.get('content-type') || 'application/octet-stream'
    })
    if (length !== file.size || (await checksum(blob)) !== file.sha)
      throw Error('Download did not match this release. Retry to repair it.')
    signal.throwIfAborted()
    // The runtime's module doubles as a nested worker and needs isolation headers offline.
    await cache.put(
      key(file),
      new Response(blob, {
        headers: {
          'Content-Type': blob.type,
          'Content-Length': String(length),
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin'
        }
      })
    )
    done += length
  }
  const shell = await caches.open('uv-shell-' + release.id)
  const saved = new Set((await shell.keys()).map((k) => new URL(k.url).pathname))
  for (const path of Object.keys(release.files)) {
    if (engine(path) || saved.has(path)) continue
    const r = await fetch(path)
    if (!r.ok || (await checksum(await r.clone().blob())) !== release.files[path].sha)
      throw Error('Reconnect to repair offline files.')
    await shell.put(path, r)
  }
  if (!(await shell.match('/release.json')))
    await shell.put(
      '/release.json',
      new Response(JSON.stringify(release), { headers: { 'Content-Type': 'application/json' } })
    )
  const info = (await status())[model]
  if (gpu ? info.gpuBytes : info.bytes) throw Error('Check available space and retry.')
}

export async function removeGPU() {
  const cache = await caches.open(CACHE)
  for (const [path, file] of Object.entries(release.files)) {
    if (path.startsWith('/gpu/')) await cache.delete(key(file))
  }
}

export async function remove(model) {
  const cache = await caches.open(CACHE)
  const local = await status()
  const keep = new Set()
  for (const p of profiles) {
    if (p === model || !(local[p].ready || local[p].partial)) continue
    for (const [, file] of required(p)) keep.add(file.sha)
    if (local[p].hasGPU && await cache.match(key(release.files['/gpu/' + p + '.bin'])))
      for (const [, file] of gpuFiles(p)) keep.add(file.sha)
  }
  await cache.delete(proof(model))
  for (const [, file] of [...required(model), ...gpuFiles(model)])
    if (!keep.has(file.sha)) await cache.delete(key(file))
}
