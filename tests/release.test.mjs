import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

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
      assert.ok(release.files[key] || key === '/release.json', 'Missing ' + key)
  }
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/examples/')).length, 4)
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/weights/')).length, 3)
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
test('only Tiny and Full are offered, with matching sizes and pinned downloads', () => {
  const weights = Object.keys(release.files).filter((p) => p.startsWith('/weights/')).sort()
  assert.deepEqual(weights, ['/weights/display.onnx', '/weights/full.onnx', '/weights/tiny.onnx'])
  const page = read('about.html').toString()
  const form = read('index.html').toString()
  assert.deepEqual([...form.matchAll(/data-model="(\w+)"/g)].map((m) => m[1]), ['tiny', 'full'])
  assert.doesNotMatch(page, /lite\.onnx/i)
  for (const path of weights) {
    const url = '/resolve/' + release.revision + '/v' + release.version + '/' + path.split('/').pop()
    assert.ok(page.includes(url + '?download=true'), url)
  }
  const { detector, Lite, Tiny } = JSON.parse(read('src/benchmark.json')).modelBytes
  assert.equal(detector, release.files['/weights/display.onnx'].size)
  assert.equal(Tiny, release.files['/weights/tiny.onnx'].size)
  const previous = read('weights/lite.onnx')
  assert.equal(Lite, previous.length)
  assert.equal(createHash('sha256').update(previous).digest('hex'), release.previousLite)
})
test('every chart keeps unread cases in the same denominator', () => {
  const data = JSON.parse(read('src/benchmark.json'))
  for (const [, numeric, exact, wrong, unread, background] of data.crops.concat(data.readers)) {
    assert.equal(numeric + wrong + unread, data.meters)
    assert.ok(exact <= numeric && background <= data.backgrounds)
  }
})
