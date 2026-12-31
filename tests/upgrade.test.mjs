import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const sw = readFileSync('dist/sw.js', 'utf8')
const release = JSON.parse(readFileSync('dist/release.json', 'utf8'))
const origin = 'https://reader.example'
const lite = origin + '/.asset/' + release.previousLite
const checked = origin + '/.checked/lite/code-' + release.previousLite
const path = '/weights/tiny.onnx'
const tiny = origin + '/.asset/' + release.files[path].sha

function upgrade(keys, broken = false) {
  const fetched = []
  const store = new Map(keys.map((key) => [key, true]))
  const cache = {
    keys: () => Array.from(store.keys(), (url) => ({ url })),
    put: (key, value) => store.set(key, value)
  }
  const stage = runInNewContext(sw + '\nstageTiny', {
    URL, crypto,
    self: { location: { origin }, addEventListener() {} },
    caches: { open: () => cache },
    fetch: (file) => {
      fetched.push(file)
      assert.equal(file, path)
      return new Response(broken ? 'truncated' : readFileSync('dist' + file))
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

test('stage only the missing Tiny weights for an installed Lite reader', async () => {
  const { store, fetched, stage } = upgrade([lite, checked])
  await stage()
  await stage()
  assert.deepEqual(fetched, [path])
  assert.ok(store.has(tiny) && store.has(lite) && store.has(checked))
})

test('skip automatic downloads when Lite is absent or incomplete', async () => {
  for (const keys of [[], [lite], [checked], [lite, checked, tiny]]) {
    const { stage, fetched } = upgrade(keys)
    await stage()
    assert.deepEqual(fetched, [])
  }
})

test('reject a damaged replacement without discarding the saved reader', async () => {
  const { store, stage } = upgrade([lite, checked], true)
  await assert.rejects(stage(), /update incomplete/)
  assert.deepEqual(Array.from(store.keys()), [lite, checked])
})
