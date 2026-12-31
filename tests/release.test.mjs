import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expandFlash, unpack, graphs, detectorFor } from '../src/graphs.js'
import { restore } from '../src/overlay.js'
import { cpuThreads } from '../src/acceleration.js'

const read = (path) => readFileSync('dist/' + path)
const release = JSON.parse(read('release.json'))
test('all published assets match the embedded offline manifest', () => {
  assert.ok(
    read('sw.js')
      .toString()
      .startsWith('const release=' + JSON.stringify(release) + '\n')
  )
  for (const [file, { sha, size }] of Object.entries(release.files)) {
    const payload = read(file)
    assert.equal(payload.length, size)
    assert.equal(createHash('sha256').update(payload).digest('hex'), sha)
  }
  for (const file of ['index.html', 'about.html', 'update.html']) {
    const html = read(file).toString()
    assert.doesNotMatch(html, /<!--(TOP|COMMON|END)-->|{{|<script[^>]+src="https?:/)
    for (const [, key] of html.matchAll(/(?:href|src)="(\/[^"#?]+)(?:#[^"]*)?"/g))
      assert.ok(release.files[key.split('?')[0]] || key === '/release.json' || key === '/?model=flash', 'Missing ' + key)
  }
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/examples/')).length, 4)
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/weights/')).length, 5)
})
test('the update page can check production independently of the offline shell', () => {
  assert.equal(JSON.parse(read('current.json')).id, release.id)
  assert.ok(!release.files['/current.json'])
  assert.ok(release.files['/update.html'])
  assert.ok(release.files['/src/update.js'])
  for (const path of ['index.html', 'about.html']) {
    assert.match(read(path).toString(), /href="\/update\.html"/)
  }
})
test('Flash, Tiny and Full are offered with matching sizes and pinned downloads', () => {
  const weights = Object.keys(release.files).filter((p) => p.startsWith('/weights/')).sort()
  assert.deepEqual(weights, ['/weights/display.uvp', '/weights/flash-display.uvq', '/weights/flash.uvq',
    '/weights/full.ort', '/weights/tiny.uvp'])
  assert.deepEqual(release.graphs, graphs)
  const page = read('about.html').toString()
  const form = read('index.html').toString()
  assert.deepEqual([...form.matchAll(/data-model="(\w+)"/g)].map((m) => m[1]), ['flash', 'tiny', 'full'])
  assert.doesNotMatch(page, /lite\.onnx/i)
  for (const [path, meta] of Object.entries(release.sources)) {
    const url = '/resolve/' + release.revision + '/v' + release.modelVersion + '/' + path.split('/').pop()
    assert.ok(page.includes(url + '?download=true'), url)
    assert.equal(createHash('sha256').update(read(path)).digest('hex'), meta.sha)
    assert.equal(read(path).length, meta.size)
  }
  const { detector, Lite, Tiny } = JSON.parse(read('src/benchmark.json')).modelBytes
  assert.equal(detector, release.sources['/weights/display.onnx'].size)
  assert.equal(Tiny, release.sources['/weights/tiny.onnx'].size)
  const previous = read('weights/lite.onnx')
  assert.equal(Lite, previous.length)
  assert.equal(createHash('sha256').update(previous).digest('hex'), release.previous.readers.lite)
  const runtime = Object.entries(release.files).filter(([key]) => key.startsWith('/ort/'))
  const size = runtime.reduce((n, [, file]) => n + file.size, 0)
  const total = (profile) => release.files[graphs[detectorFor(profile)]].size + release.files[graphs[profile]].size
  const { tinyInstallBytes } = JSON.parse(read('src/benchmark.json'))
  assert.deepEqual(tinyInstallBytes.at(-1), ['v' + release.version, size, total('tiny')])
  for (const profile of ['tiny', 'full', 'flash']) {
    const mib = ((total(profile) + size) / 1048576).toFixed(2)
    assert.ok(page.includes('<td>' + mib + ' MiB</td>'))
  }
})
test('packed tensors restore the original optimized detector and reader byte for byte', () => {
  const expected = {
    display: '9b8f578d69de6fcc3876ecf4d2e18723450b102a54454a0837c3b1054a2712cf',
    tiny: 'c2329147112327acfc673aeb9e2da7a011d266f920f2e00da6e8bd4ee20a80aa'
  }
  for (const [model, sha] of Object.entries(expected)) {
    const buffer = Uint8Array.from(read(graphs[model])).buffer
    assert.equal(createHash('sha256').update(unpack(buffer)).digest('hex'), sha)
    assert.throws(() => unpack(buffer.slice(0, -1)), /Truncated|Malformed/)
    new DataView(buffer).setUint32(12, 1, true)
    assert.throws(() => unpack(buffer), /Malformed/)
  }
  assert.throws(() => unpack(new ArrayBuffer(12)), /Invalid/)
})
test('every chart keeps unread cases in the same denominator', () => {
  const data = JSON.parse(read('src/benchmark.json'))
  for (const [, numeric, exact, wrong, unread, background] of [...data.crops, ...data.readers, data.flash.results]) {
    assert.equal(numeric + wrong + unread, data.meters)
    assert.ok(exact <= numeric && background <= data.backgrounds)
  }
})
test('optional GPU files reconstruct all pinned ONNX graphs without duplicating the weights', () => {
  for (const model of ['display', 'tiny', 'full']) {
    const path = graphs[model]
    const patch = read('gpu/' + model + '.bin')
    const base = read(path)
    const actual = restore(base, patch)
    const source = release.sources['/weights/' + model + '.onnx']
    assert.equal(actual.byteLength, source.size)
    assert.equal(createHash('sha256').update(actual).digest('hex'), source.sha)
    assert.ok(patch.length < source.size / 4)
    assert.throws(() => restore(base, patch.subarray(0, 11)), /Invalid/)
    assert.throws(() => restore(base, patch.subarray(0, patch.length - 1)), /Incomplete|Invalid/)
  }
})
test('Flash expands to the two tested ORT graphs without any GPU sidecar', () => {
  const expected = {
    flashDisplay: '7e95eb00844ccfb70a0e6573765b167f3daf90de267e448e74e8c92182c0dd12',
    flash: '096b151f8560dd3bbe1ebf3d79f72b0a343d1ff5f0980d7d4a2368f912dfb470'
  }
  const { flash } = JSON.parse(read('src/benchmark.json'))
  assert.equal(flash.detectorBytes, release.files[graphs.flashDisplay].size)
  assert.equal(flash.readerBytes, release.files[graphs.flash].size)
  for (const [model, sha] of Object.entries(expected)) {
    const data = Uint8Array.from(read(graphs[model])).buffer
    assert.equal(createHash('sha256').update(expandFlash(data)).digest('hex'), sha)
    assert.ok(!release.files['/gpu/' + model + '.bin'])
    assert.throws(() => expandFlash(data.slice(0, -1)), /Truncated|Malformed/)
    new DataView(data).setUint32(16, 65, true)
    assert.throws(() => expandFlash(data), /Malformed/)
  }
})
test('thread choice honors isolation, available cores and explicit overrides', () => {
  assert.equal(cpuThreads('wasm4', false, 8), 1)
  assert.equal(cpuThreads('wasm4', true, 2), 1)
  assert.equal(cpuThreads(undefined, true, 4), 2)
  assert.equal(cpuThreads('wasm2', true, 16), 2)
  assert.equal(cpuThreads('wasm4', true, 8), 4)
})
