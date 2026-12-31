import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as lucide from 'lucide'
import { template } from './chrome.mjs'
import { revision, hashes, verifyHub } from './models.mjs'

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
for (const file of ['index.html', 'about.html']) compile(file)
for (const file of [
  'benchmark.json',
  'camera.js',
  'icon-192.png',
  'icon-512.png',
  'inference.worker.js',
  'mark.svg',
  'pipeline.js',
  'pixels.js',
  'reader.js',
  'site.css',
  'site.webmanifest',
  'storage.js',
  'story.css',
  'story.js'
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
for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
  copy('ort/' + file, 'node_modules/onnxruntime-web/dist/' + file)
for (const [key, pkg] of Object.entries({ body: 'dm-sans', heading: 'space-grotesk' }))
  copy(
    'fonts/' + key + '.woff2',
    'node_modules/@fontsource-variable/' + pkg + '/files/' + pkg + '-latin-wght-normal.woff2'
  )
copy('fonts/mono.woff2', 'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2')
for (const [k, hash] of Object.entries(hashes)) {
  const file = 'weights/' + k + '.onnx'
  copy(file)
  if (files['/' + file].sha !== hash) throw Error('Unexpected model ' + k)
}
if (process.env.VERCEL === '1' || process.argv.includes('--verify-hub')) await verifyHub(files)
const worker = readFileSync('sw.js', 'utf8')
const release = { id: digest(JSON.stringify(files) + worker + revision).slice(0, 12), revision, files }
const json = JSON.stringify(release)
writeFileSync('dist/release.json', json)
writeFileSync('dist/sw.js', 'const release=' + json + '\n' + worker)
console.log('Built ' + release.id + ' with ' + Object.keys(files).length + ' files')
