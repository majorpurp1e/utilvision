import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const sw = readFileSync('dist/sw.js', 'utf8')
const release = JSON.parse(readFileSync('dist/release.json', 'utf8'))
const origin = 'https://reader.example'
const oldKeys = (model) => {
  const sha = release.previous.readers[model]
  return [origin + '/.asset/' + sha, origin + '/.checked/' + model + '/code-' + sha]
}
const asset = (path) => origin + '/.asset/' + release.files[path].sha
const shared = Object.keys(release.files).filter((path) => path.startsWith('/ort/'))
shared.push(release.graphs.display)

function upgrade(keys, broken) {
  const fetched = []
  const store = new Map(keys.map((key) => [key, true]))
  const cache = {
    keys: () => Array.from(store.keys(), (url) => ({ url })),
    match: (key) => store.get(key),
    put: (key, value) => store.set(key, value)
  }
  const stage = runInNewContext(sw + '\nstageReaders', {
    URL, crypto,
    self: { location: { origin }, addEventListener() {} },
    caches: { open: () => cache },
    fetch: (file) => {
      fetched.push(file)
      return new Response(broken === file ? 'truncated' : readFileSync('dist' + file))
    }
  })
  return { store, fetched, stage }
}

test('only the same-origin update page can activate the matching release', async () => {
  const listeners = {}
  let activations = 0
  runInNewContext(sw, {
    URL,
    self: {
      location: { origin },
      addEventListener: (type, fn) => (listeners[type] = fn),
      skipWaiting: async () => { activations++ }
    }
  })
  const request = {
    origin, source: { type: 'window', url: origin + '/update.html' },
    data: { type: 'activate-release', id: release.id },
    waitUntil: (p) => p
  }
  listeners.message({ ...request, data: { ...request.data, id: 'previous' } })
  listeners.message({ ...request, source: { type: 'window', url: origin + '/' } })
  listeners.message({ ...request, origin: 'https://elsewhere.example' })
  assert.equal(activations, 0)
  listeners.message(request)
  assert.equal(activations, 1)
})

test('migrate installed Lite, Tiny and Full independently, sharing the runtime', async () => {
  for (const models of [['lite'], ['tiny'], ['full'], ['tiny', 'full']]) {
    const old = models.flatMap(oldKeys)
    const { store, fetched, stage } = upgrade(old)
    const existing = '/ort/ort.wasm.min.mjs'
    store.set(asset(existing), new Response(readFileSync('dist' + existing)))
    await stage()
    await stage()
    const expected = [...shared.filter((path) => path !== existing),
      ...models.map((model) => release.graphs[model === 'lite' ? 'tiny' : model])]
    assert.deepEqual(fetched.sort(), expected.sort())
    assert.ok(old.every((key) => store.has(key)))
  }
})

test('no automatic downloads for new visitors, partial installs or stale proofs', async () => {
  const [lite, checked] = oldKeys('lite')
  for (const keys of [[], [lite], [checked], [lite, oldKeys('full')[1]], [asset(release.graphs.tiny)]]) {
    const { stage, fetched } = upgrade(keys)
    await stage()
    assert.deepEqual(fetched, [])
  }
})

test('reject a damaged replacement without discarding the saved reader', async () => {
  const old = oldKeys('tiny')
  const { store, stage } = upgrade(old, release.graphs.tiny)
  await assert.rejects(stage(), /update incomplete/)
  assert.ok(old.every((key) => store.has(key)))
  assert.ok(!store.has(asset(release.graphs.tiny)))
})
