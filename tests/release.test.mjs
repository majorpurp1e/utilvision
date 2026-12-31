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
  for (const file of ['index.html', 'about.html']) {
    const html = read(file).toString()
    assert.doesNotMatch(html, /<!--(TOP|COMMON|END)-->|{{|<script[^>]+src="https?:/)
    for (const [, key] of html.matchAll(/(?:href|src)="(\/[^"#?]+)(?:#[^"]*)?"/g))
      assert.ok(release.files[key] || key === '/release.json', 'Missing ' + key)
  }
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/examples/')).length, 4)
  assert.equal(Object.keys(release.files).filter((p) => p.startsWith('/weights/')).length, 3)
})
test('every chart keeps unread cases in the same denominator', () => {
  const data = JSON.parse(read('src/benchmark.json'))
  for (const [, numeric, exact, wrong, unread, background] of data.crops.concat(data.readers)) {
    assert.equal(numeric + wrong + unread, data.meters)
    assert.ok(exact <= numeric && background <= data.backgrounds)
  }
})
