import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as lucide from 'lucide'
import { template } from './chrome.mjs'
import { revision, hashes, browserFiles, verifyHub } from './models.mjs'
import { graphs } from '../src/graphs.js'
import { overlay } from './overlay.mjs'
import { restore } from '../src/overlay.js'

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
if (resolve('dist') !== resolve(root, 'dist')) throw Error('Build path mismatch')
rmSync('dist', { recursive: true, force: true })
const files = {}
const digest = (b) => createHash('sha256').update(b).digest('hex')
function put(path, data) {
  const dest = 'dist/' + path
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, data)
  files['/' + path] = { size: Buffer.byteLength(data), sha: digest(data) }
}
function copy(path, src = path) {
  put(path, readFileSync(src))
}
function compile(path) {
  const page = template(readFileSync(path, 'utf8'), path === 'about.html').replaceAll(
    /\{\{([A-Za-z0-9]+)\}\}/g,
    (_, name) => {
      const nodes = lucide[name]
      if (!nodes) throw Error('Unknown icon ' + name)
      const body = nodes
        .map(
          ([tag, attrs]) =>
            '<' +
            tag +
            ' ' +
            Object.entries(attrs)
              .map(([k, v]) => k + '="' + v + '"')
              .join(' ') +
            '/>'
        )
        .join('')
      return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">' + body + '</svg>'
    }
  )
  put(path, page)
}
for (const file of ['index.html', 'about.html', 'update.html']) compile(file)
for (const file of [
  'benchmark.json',
  'acceleration.js',
  'camera.js',
  'engine.js',
  'execution.js',
  'graphs.js',
  'icon-192.png',
  'icon-512.png',
  'inference.worker.js',
  'mark.svg',
  'overlay.js',
  'pipeline.js',
  'pixels.js',
  'reader.js',
  'site.css',
  'site.webmanifest',
  'storage.js',
  'story.css',
  'story.js',
  'update.js'
])
  copy('src/' + file)
const credits = [
  ['ONNX Runtime Web', 'notices/onnxruntime.txt'],
  ['Lucide', 'node_modules/lucide/LICENSE'],
  ['DM Sans', 'node_modules/@fontsource-variable/dm-sans/LICENSE'],
  ['Space Grotesk', 'node_modules/@fontsource-variable/space-grotesk/LICENSE'],
  ['IBM Plex Mono', 'node_modules/@fontsource/ibm-plex-mono/LICENSE']
]
put(
  'notices.txt',
  credits
    .map(([name, path]) => name + '\n\n' + readFileSync(path, 'utf8').replaceAll('\r\n', '\n'))
    .join('\n\n')
)
for (const file of ['glare', 'indoor', 'round', 'breaker']) copy('examples/' + file + '.png')
const ort = 'node_modules/onnxruntime-web/dist/'
copy('ort/ort.wasm.min.mjs', ort + 'ort.wasm.min.mjs')
for (const file of ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'])
  copy('gpu/' + file, ort + file)
for (const [file, sha] of Object.entries(browserFiles)) {
  const dest = file.replace(/^runtime\//, 'ort/reduced/')
  copy(dest, file)
  if (files['/' + dest].sha !== sha) throw Error('Unexpected browser asset ' + file)
}
for (const [key, pkg] of Object.entries({ body: 'dm-sans', heading: 'space-grotesk' }))
  copy(
    'fonts/' + key + '.woff2',
    'node_modules/@fontsource-variable/' + pkg + '/files/' + pkg + '-latin-wght-normal.woff2'
  )
copy('fonts/mono.woff2', 'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2')
// Keep old URLs functional for open tabs, outside the v2.2 offline manifest.
const sources = {}
for (const [k, hash] of Object.entries(hashes)) {
  const path = '/weights/' + k + '.onnx'
  const data = readFileSync('.' + path)
  if (digest(data) !== hash) throw Error('Unexpected source model ' + k)
  sources[path] = { size: data.length, sha: hash }
  const base = readFileSync('.' + graphs[k])
  const patch = overlay(base, data)
  if (digest(restore(base, patch)) !== hash) throw Error('GPU reconstruction failed for ' + k)
  put('gpu/' + k + '.bin', patch)
  writeFileSync('dist' + path, data)
}
if (process.env.VERCEL === '1' || process.argv.includes('--verify-hub')) await verifyHub(sources)
const previous = {
  readers: {
    lite: '0da94021fb33310b53f471caa5133252e4523bb5cb05cc2060caa942971c9394',
    tiny: hashes.tiny, full: hashes.full
  },
  shared: [hashes.display]
}
const lite = readFileSync('compatibility/lite.onnx')
if (digest(lite) !== previous.readers.lite) throw Error('Unexpected v2.0 compatibility file')
writeFileSync('dist/weights/lite.onnx', lite)
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  const data = readFileSync(ort + file)
  previous.shared.push(digest(data))
  writeFileSync('dist/ort/' + file, data)
}
const worker = readFileSync('sw.js', 'utf8')
const metadata = { version: '2.3', modelVersion: '2.1', revision, sources, graphs, previous, files }
const release = { id: digest(JSON.stringify(metadata) + worker).slice(0, 12), ...metadata }
const json = JSON.stringify(release)
// This live version check must stay outside the offline manifest, including on future releases.
writeFileSync('dist/current.json', JSON.stringify({ id: release.id }))
writeFileSync('dist/release.json', json)
writeFileSync('dist/sw.js', 'const release=' + json + '\n' + worker)
console.log('Built ' + release.id + ' with ' + Object.keys(files).length + ' files')
