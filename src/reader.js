import { connect, status, prepare, confirm, profiles, formatSize, remove, removeGPU, version } from './storage.js'
import { cpuThreads, engineLabel, gpuMode, devicePolicy } from './acceleration.js'
import { createSession, probeGPU } from './execution.js'
import { cameraFor } from './camera.js'

const $ = (id) => document.getElementById(id)
const title = (s) => s[0].toUpperCase() + s.slice(1)
const examples = [
  ['round', 'Round meter', '00037'],
  ['glare', 'Sun glare', '00001'],
  ['indoor', 'Indoor LCD', '020025'],
  ['breaker', 'Breaker box', '']
]
const [photo, video, run] = [$('preview'), $('video'), $('run')]
const downloadIcon = run.querySelector('svg')
const nameOf = (k) => title(k)
const descriptions = {
  tiny: 'Compact reader for everyday scans.',
  full: 'Our strongest model on development photos.',
  flash: 'Fast CPU scans with WASM.'
}
const engineKey = (profile) => profile === 'flash' ? 'uv-flash-engine' : 'uv-engine'
const engine = $('engine')
const cpu = 'wasm' + cpuThreads()
const policy = (profile) => devicePolicy(navigator.deviceMemory, matchMedia('(pointer: coarse)').matches, profile)
let mode = cpu, session, gpuAvailable = false, pendingGPU, fallback = false

function prefer(value, remember = false) {
  if (mode !== value) closeEngine()
  mode = value
  engine.value = mode
  fallback = false
  if (remember) {
    try { localStorage.setItem(engineKey(model), mode) } catch {}
  }
}

function setupEngines(available, local, preferred) {
  gpuAvailable = available
  const options = cpuThreads('wasm2') === 1 ? ['wasm1'] : ['wasm2', 'wasm4']
  if (available && preferred !== 'flash') {
    options.unshift('webgpu')
    if (policy(preferred).hybrid) options.unshift('hybrid')
  }
  engine.replaceChildren(...options.map((id) => new Option(engineLabel(id), id)))
  let previous
  try { previous = localStorage.getItem(engineKey(preferred)) } catch {}
  const installed = local[preferred].ready || local[preferred].bytes === 0
  const gpuSaved = !local[preferred].gpuBytes
  const automatic = options.includes('hybrid') && (gpuSaved || (!installed && !navigator.connection?.saveData))
  prefer(options.includes(previous) ? previous : automatic ? 'hybrid' : cpu)
}

function useGPU() {
  return model !== 'flash' && gpuMode(mode) && gpuAvailable && (!saved?.[model]?.gpuBytes || navigator.onLine)
}

function needsGPU() {
  return !savingGPU && !fallback && useGPU() && !!saved?.[model]?.gpuBytes
}

function switchToCPU() {
  closeEngine()
  prefer(cpu)
  fallback = true
  message('WebGPU unavailable. Switching to ' + engineLabel(cpu) + '…')
}
let model = 'tiny',
  saved,
  source = examples[0],
  cancel,
  savingGPU,
  blobURL
const camera = cameraFor(video)
let stream = false,
  continuous = false,
  loop,
  queuedScan
let epoch = 0,
  busy = false,
  reading = ''
const memory = {
  read() {
    try {
      return localStorage.getItem('uv-reader')
    } catch {
      return null
    }
  },
  save(m) {
    try {
      localStorage.setItem('uv-reader', m)
    } catch {}
  }
}

function warn(text = '') {
  $('error').textContent = text
  $('error').hidden = !text
}
function message(text) {
  $('hint').textContent = text
}
function refresh() {
  const transferring = !!(cancel || savingGPU)
  for (const m of profiles) {
    $(m).setAttribute('aria-pressed', String(model === m))
    $(m).disabled = transferring
  }
  const info = saved?.[model],
    online = navigator.onLine
  const ready = info?.ready && !needsGPU()
  engine.disabled = !info || busy || transferring || !!stream || engine.options.length < 2
  for (const option of engine.options)
    if (gpuMode(option.value)) option.disabled = !online && !!info?.gpuBytes
  if (!online && info?.gpuBytes && gpuMode(mode) && !busy && !savingGPU) prefer(cpu)
  $('connection').textContent = !saved
    ? 'Checking device…'
    : info.ready
      ? 'Ready offline'
      : online
        ? 'Manage downloads'
        : 'Offline'
  $('statusBtn').classList.toggle('online', !!ready)
  $('modelDetail').textContent = descriptions[model]
  $('size').textContent = ready ? 'Saved · v2.3' : info ? formatSize(info.bytes + (needsGPU() ? info.gpuBytes : 0)) : ''
  $('runText').textContent = !info
    ? 'Preparing…'
    : cancel
      ? 'Downloading…'
      : busy
        ? 'Reading…'
        : ready
          ? continuous
            ? 'Stop live scan'
            : 'Read meter'
          : !online && info.bytes
            ? 'Connect to download'
            : info.ready ? 'Add WebGPU' : (info.partial ? 'Repair ' : 'Download ') + nameOf(model)
  downloadIcon.style.display = ready || busy ? 'none' : ''
  run.disabled = !info || (busy && !continuous) || (!online && !!info?.bytes)
  if (continuous) $('runText').textContent = 'Stop live scan'
  $('manage').disabled = $('statusBtn').disabled = !info || transferring
  $('transfer').hidden = !transferring
  $('cancel').textContent = savingGPU ? 'Cancel GPU' : 'Cancel'
  $('scanning').hidden = !busy || !!cancel
  $('zoom').hidden = !!stream
  $('live').disabled = !!stream
}
function promptForModel() {
  if (!saved) return
  if (needsGPU()) message(saved[model].ready
    ? 'Add GPU acceleration or keep scanning with WASM.'
    : 'Includes offline WASM fallback. Choose WASM for a smaller download.')
  else if (saved[model].ready && mode === 'hybrid') message('Hybrid compares both engines on the round meter example.')
  else if (saved[model].ready && mode === 'webgpu') message('WebGPU may take a few seconds to start.')
  else if (saved[model].ready) message('Ready offline. Run a scan or choose a different photo.')
  else if (!navigator.onLine && saved[model].bytes)
    message('Choose a saved model or reconnect to download this one.')
  else if (model === 'flash') message('Lower accuracy than Tiny. Check each digit.')
  else message('One download includes the reader and offline examples.')
}
function resetResult() {
  reading = ''
  $('reading').textContent = '– – – – –'
  $('copy').disabled = true
  $('resultModel').textContent = ''
  $('resultTitle').textContent = 'Meter reading'
  $('explain').textContent = 'Your reading will appear here after a scan.'
  $('details').hidden = $('overlay').hidden = true
  $('result').classList.remove('check', 'hasValue')
  $('crop').width = $('overlay').width = 0
}
function closeEngine() {
  session?.close()
  session = null
  $('engineState').hidden = true
  $('engineState').dataset.phase = 'idle'
}
function engineChanged({ phase, cpuMs, gpuMs }) {
  const state = $('engineState')
  const comparison = mode === 'hybrid' && cpuMs && gpuMs ?
    ' · Example ' + Math.round(cpuMs) + ' ms CPU / ' + Math.round(gpuMs) + ' ms GPU' : ''
  state.dataset.phase = phase
  state.hidden = phase === 'idle'
  state.textContent = {
    idle: '',
    checking: 'Checking WASM speed on the round meter…',
    warming: mode === 'hybrid' ? 'WASM ready · Checking WebGPU…' : 'Checking WebGPU…',
    ready: 'WebGPU ready' + comparison,
    slower: 'Using WASM' + comparison,
    failed: 'WebGPU unavailable · Using WASM'
  }[phase]
  fallback = phase === 'failed'
}
function reader() {
  return session ??= createSession({
    model, mode, cpu: gpuMode(mode) ? cpu : mode, serial: policy(model).serial,
    build: version(), changed: engineChanged
  })
}
function warm() {
  // A slow adapter probe must not block opening a saved WASM reader.
  if (pendingGPU && !busy && !savingGPU && saved) {
    setupEngines(pendingGPU, saved, model)
    pendingGPU = null
    refresh()
    if (!stream && $('details').hidden) promptForModel()
  }
  if (mode === 'hybrid' && !savingGPU && !fallback && saved?.[model]?.ready && !saved[model].gpuBytes && !busy && !document.hidden)
    reader().schedule(continuous)
}
function getImage(input) {
  const w = input.videoWidth || input.naturalWidth,
    h = input.videoHeight || input.naturalHeight
  if (!w || !h) throw Error('No image to scan')
  const ratio = Math.min(1, 3200 / Math.max(w, h), Math.sqrt(8000000 / (w * h)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * ratio))
  canvas.height = Math.max(1, Math.round(h * ratio))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(input, 0, 0, canvas.width, canvas.height)
  return canvas
}
function draw(data, image) {
  const canvas = $('overlay')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  ctx.lineWidth = Math.max(2, canvas.width / 365)
  for (const [box, color] of [
    [data.lcd, '#a8ffca'],
    [data.field, '#ffb554']
  ]) {
    if (!box) continue
    ctx.strokeStyle = color
    ctx.strokeRect(
      box[0] * canvas.width,
      box[1] * canvas.height,
      (box[2] - box[0]) * canvas.width,
      (box[3] - box[1]) * canvas.height
    )
  }
  canvas.hidden = !data.lcd && !data.field
  const p = data.crop,
    c = $('crop')
  c.hidden = !p
  if (!p) return
  c.width = p.w
  c.height = p.h
  const target = c.getContext('2d'),
    pixels = target.createImageData(p.w, p.h)
  for (let i = 0, j = 0; i < p.rgb.length; i += 3, j += 4) {
    pixels.data[j] = p.rgb[i]
    pixels.data[j + 1] = p.rgb[i + 1]
    pixels.data[j + 2] = p.rgb[i + 2]
    pixels.data[j + 3] = 255
  }
  target.putImageData(pixels, 0, 0)
}
function show(data, image) {
  reading = data.reading
  const example = stream ? null : source
  const uncertain =
    reading &&
    (data.confidence < 0.9 || data.route === 'confirmed_digits' || (example && example[2] !== reading))
  $('reading').textContent = reading || '—'
  $('copy').disabled = !reading
  $('resultModel').textContent = nameOf(data.model) + ' · v2.3'
  $('resultTitle').textContent = reading
    ? uncertain
      ? 'Check reading'
      : 'Predicted reading'
    : data.crop
      ? 'Unreadable digits'
      : 'No display found'
  $('result').classList.toggle('check', !!uncertain)
  $('result').classList.toggle('hasValue', !!reading)
  $('explain').textContent = reading
    ? uncertain
      ? 'Compare each digit and the decimal point with the photo.'
      : 'Check the display and register before using this value.'
    : data.crop
      ? 'Try a sharper image without glare.'
      : 'Keep one digital display in view and try again.'
  $('details').hidden = false
  $('legend').hidden = !data.lcd || !!stream
  $('compare').hidden = !example
  $('reference').textContent = example ? example[2] || 'No reading' : ''
  $('times').textContent =
    (data.backend === 'webgpu' ? 'WebGPU' : engineLabel('wasm' + data.threads)) + ' · ' +
    Math.round(data.detectMs) +
    ' ms detection · ' +
    Math.round(data.readMs) +
    ' ms OCR · ' +
    Math.round(data.totalMs) +
    ' ms total'
  draw(data, image)
}
async function scan() {
  if (busy || !saved?.[model]?.ready) return
  const token = epoch
  busy = true
  warn()
  refresh()
  try {
    if (!stream) await photo.decode()
    if (token !== epoch) return
    const canvas = getImage(stream ? video : photo)
    message(mode === 'webgpu' && session?.phase !== 'ready' && !saved[model].gpuBytes
      ? 'Checking WebGPU on this device…' : 'Reading on this device…')
    const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    const result = await reader().scan(image, { cpuOnly: !!saved[model].gpuBytes, live: continuous })
    if (token !== epoch) return
    show(result, canvas)
    message(continuous ? 'Scanning live. Capture to keep a still photo.' :
      fallback ? 'Completed with WASM.' : 'Completed on this device.')
    if (!continuous && innerWidth < 760) $('result').scrollIntoView({ block: 'nearest' })
  } catch (e) {
    if (token === epoch) {
      resetResult()
      if (continuous) stopCamera()
      closeEngine()
      saved = await status()
      warn(
        saved[model].ready
          ? 'Could not read this image. Try a smaller photo or reload the reader.'
          : 'Some files are missing. Reconnect to repair the download.'
      )
      promptForModel()
    }
  } finally {
    busy = false
    refresh()
    warm()
    if (continuous && stream) loop = setTimeout(scan, 500)
    else if (queuedScan === epoch) {
      queuedScan = null
      scan()
    }
  }
}
async function install() {
  const controller = new AbortController()
  cancel = controller
  busy = true
  warn()
  refresh()
  $('progress').value = 0
  try {
    const { signal } = controller
    const gpu = mode === 'webgpu' && useGPU()
    const base = saved[model].bytes
    const total = base + (gpu ? saved[model].gpuBytes : 0)
    const progress = (n) => {
      $('progress').value = total ? n / total : 1
      message(formatSize(n) + ' of ' + formatSize(total) + ' · Keep this tab open')
    }
    if (!saved[model].ready) {
      await prepare(model, progress, signal)
      message('Checking the offline reader…')
      signal.throwIfAborted()
      await reader().verifyCPU()
      signal.throwIfAborted()
      await confirm(model)
    }
    if (gpu) {
      try {
        await prepare(model, (n) => progress(base + n), signal, true)
        signal.throwIfAborted()
      } catch (error) {
        signal.throwIfAborted()
        switchToCPU()
      }
    }
    signal.throwIfAborted()
    navigator.storage?.persist?.().catch(() => false)
    memory.save(model)
    return true
  } catch (err) {
    if (controller.signal.aborted) message('Download canceled. Retry to finish saving the files.')
    else {
      closeEngine()
      warn(err.name === 'QuotaExceededError' ? 'Storage is full. Free space and try again.' : err.message)
      message('Check your connection and device storage.')
    }
    return false
  } finally {
    cancel = null
    busy = false
    saved = await status()
    refresh()
  }
}
// The optional runtime must never delay a first photo on a slow connection.
// Keep the verified WASM session alive during download, cancellation and retry.
async function saveAcceleration() {
  const controller = new AbortController()
  const { signal } = controller
  savingGPU = controller
  const state = $('engineState')
  state.hidden = false
  state.dataset.phase = 'saving'
  state.textContent = 'Saving WebGPU · WASM ready'
  $('progress').value = 0
  refresh()
  let success = false
  try {
    await prepare(model, (done, total) => {
      if (signal.aborted) return
      $('progress').value = total ? done / total : 1
    }, signal, true)
    signal.throwIfAborted()
    success = true
  } catch {
    // An incomplete add-on can be resumed without downloading WASM again.
  } finally {
    try {
      saved = await status()
    } catch {
      success = false
    }
    savingGPU = null
    if (success && !saved[model].gpuBytes) {
      state.hidden = true
      state.dataset.phase = 'idle'
      warm()
    } else {
      // The in-flight worker already uses the CPU setting. Keep its frame.
      mode = cpu
      engine.value = mode
      fallback = true
      state.dataset.phase = 'failed'
      state.textContent = signal.aborted ? 'GPU download canceled · Using WASM' : 'WebGPU unavailable · Using WASM'
    }
    refresh()
  }
}
run.onclick = async () => {
  if (continuous) {
    stopCamera()
    resetResult()
    return
  }
  if ((!saved[model].ready || (mode === 'webgpu' && needsGPU())) && !(await install())) return
  if (mode === 'hybrid' && needsGPU()) void saveAcceleration()
  await scan()
}
$('cancel').onclick = () => {
  if (savingGPU) {
    savingGPU.abort()
    return
  }
  cancel?.abort()
  closeEngine()
}

function choose(m) {
  if (cancel || savingGPU || !saved) return
  epoch++
  resetResult()
  warn()
  stopCamera()
  if (busy || m !== model) {
    closeEngine()
    fallback = false
  }
  if (m !== model && (m === 'flash' || model === 'flash')) setupEngines(gpuAvailable, saved, m)
  model = m
  if (saved[model].ready) memory.save(model)
  refresh()
  promptForModel()
  warm()
}
for (const m of profiles) $(m).onclick = () => choose(m)
engine.onchange = () => {
  if (busy || stream || !saved) return
  closeEngine()
  prefer(engine.value, true)
  choose(model)
}

function stopCamera() {
  const wasLive = continuous
  clearTimeout(loop)
  camera.stop()
  stream = false
  continuous = false
  $('photo').hidden = false
  $('liveControls').hidden = true
  $('sourceName').textContent = source ? 'Example · ' + source[1] : 'Your photo'
  epoch++
  promptForModel()
  refresh()
  if (wasLive) warm()
}
async function select(item, url) {
  stopCamera()
  const id = ++epoch
  resetResult()
  warn()
  if (blobURL) URL.revokeObjectURL(blobURL)
  blobURL = url.startsWith('blob:') ? url : null
  source = item
  photo.classList.toggle('example', !!item)
  $('sourceName').textContent = item ? 'Example · ' + item[1] : 'Your photo'
  for (const button of $('samples').children)
    button.setAttribute('aria-pressed', String(button.dataset.key === item?.[0]))
  photo.alt = item ? 'Example · ' + item[1] : 'Selected meter photo'
  photo.src = url
  try {
    await photo.decode()
    if (id === epoch && saved?.[model]?.ready && !busy) await scan()
    else if (id === epoch && saved?.[model]?.ready && !cancel) queuedScan = id
  } catch {
    if (id === epoch) warn('This file could not be opened. Use a JPEG, PNG or WebP image.')
  }
}
for (const item of examples) {
  const btn = document.createElement('button'),
    img = document.createElement('img')
  img.src = '/examples/' + item[0] + '.png'
  img.alt = ''
  btn.type = 'button'
  btn.dataset.key = item[0]
  btn.setAttribute('aria-pressed', String(item === source))
  btn.append(img, document.createTextNode(item[1]))
  btn.onclick = () => select(item, img.src)
  $('samples').append(btn)
}
function upload(file) {
  if (!file) return
  if (!file.type.startsWith('image/') || file.size > 35 * 1024 * 1024)
    return warn('Choose an image smaller than 35 MiB.')
  select(null, URL.createObjectURL(file))
}
for (const input of [$('cameraFile'), $('picker')])
  input.onchange = () => {
    upload(input.files[0])
    input.value = ''
  }
$('pick').onclick = () => $('picker').click()
$('take').onclick = () =>
  matchMedia('(pointer:coarse)').matches ? $('cameraFile').click() : startCamera(false)
$('live').onclick = () => startCamera(true)
$('flip').onclick = () => startCamera(continuous, true)
$('stop').onclick = () => {
  stopCamera()
  resetResult()
}
$('snap').onclick = () => {
  if (!video.videoWidth) return
  const frame = getImage(video)
  stopCamera()
  frame.toBlob((blob) => {
    if (blob) select(null, URL.createObjectURL(blob))
  }, 'image/png')
}
async function startCamera(live, flip = false) {
  stopCamera()
  resetResult()
  warn()
  try {
    if (!(await camera.start(flip))) return
    stream = true
    $('photo').hidden = true
    $('sourceName').textContent = live ? 'Live camera' : 'Camera'
    $('liveControls').hidden = false
    continuous = live && saved?.[model]?.ready
    if (continuous) scan()
    else message('Capture a still photo to read the display.')
    refresh()
  } catch {
    stopCamera()
    warn('Camera unavailable. Allow camera access in your browser or choose Upload photo.')
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) session?.suspend()
  else warm()
  if (document.hidden && stream) {
    stopCamera()
    resetResult()
  }
})
window.addEventListener('pagehide', () => {
  savingGPU?.abort()
  stopCamera()
  closeEngine()
})
window.addEventListener('pageshow', warm)
const frame = $('frame')
frame.ondragover = (e) => {
  e.preventDefault()
  $('drop').hidden = false
}
frame.ondragleave = () => {
  $('drop').hidden = true
}
frame.ondrop = (e) => {
  e.preventDefault()
  $('drop').hidden = true
  upload(e.dataTransfer.files[0])
}
$('copy').onclick = async () => {
  if (!reading) return
  try {
    await navigator.clipboard.writeText(reading)
    message('Reading copied.')
  } catch {
    message('Select the reading to copy it manually.')
  }
}
$('zoom').onclick = () => {
  $('large').src = photo.src
  $('inspect').showModal()
}
for (const close of document.querySelectorAll('[data-close]'))
  close.onclick = () => close.closest('dialog').close()
$('inspect').onclose = () => $('large').removeAttribute('src')
async function manage() {
  if (!saved) return
  saved = await status()
  $('downloads').replaceChildren()
  for (const m of profiles) {
    const row = document.createElement('div'),
      label = document.createElement('span'),
      btn = document.createElement('button')
    row.className = 'row'
    const { ready, partial, bytes } = saved[m]
    label.textContent =
      nameOf(m) + ' · ' + (ready ? 'Ready offline' : partial ? 'Needs repair' : formatSize(bytes))
    btn.textContent = ready ? 'Remove' : partial ? 'Repair' : 'Select'
    btn.onclick = async () => {
      if (!ready) {
        $('storage').close()
        choose(m)
        return
      }
      btn.disabled = true
      if (m === model) {
        epoch++
        stopCamera()
        resetResult()
        closeEngine()
      }
      await remove(m)
      saved = await status()
      refresh()
      promptForModel()
      await manage()
    }
    row.append(label, btn)
    $('downloads').append(row)
  }
  if (profiles.some((m) => saved[m].hasGPU)) {
    const row = document.createElement('div')
    row.className = 'row'
    row.textContent = 'WebGPU files'
    const btn = document.createElement('button')
    btn.textContent = 'Remove'
    btn.onclick = async () => {
      btn.disabled = true
      epoch++
      stopCamera()
      closeEngine()
      prefer(cpu, true)
      await removeGPU()
      await manage()
      refresh()
      promptForModel()
    }
    row.append(btn)
    $('downloads').append(row)
  }
  if (await caches.has('utilvision-models-v2')) {
    const row = document.createElement('div'),
      btn = document.createElement('button')
    row.className = 'row'
    row.textContent = 'Earlier version · Unused files'
    btn.textContent = 'Remove'
    btn.onclick = async () => {
      await caches.delete('utilvision-models-v2')
      row.remove()
    }
    row.append(btn)
    $('downloads').append(row)
  }
  $('storageInfo').textContent = 'Shared WASM runtime and examples · Build ' + version()
  if (!$('storage').open) $('storage').showModal()
}
$('statusBtn').onclick = $('manage').onclick = manage
window.addEventListener('online', () => {
  refresh()
  promptForModel()
})
window.addEventListener('offline', () => {
  refresh()
  promptForModel()
})
async function init() {
  try {
    const probe = probeGPU()
    const local = await connect()
    const link = new URLSearchParams(location.search).get('model')
    const linked = profiles.includes(link) && (navigator.onLine || local[link].ready || !local[link].bytes)
    const last = linked ? link : memory.read()
    let preferred = profiles.includes(last) ? last : 'tiny'
    if (!linked && !local[preferred].ready && local[preferred].bytes)
      preferred = profiles.find((m) => local[m].ready || !local[m].bytes) || preferred
    const installed = local[preferred].ready
    setupEngines(installed ? null : await probe, local, preferred)
    // Recheck updated, fully cached graphs offline. The active reader is loaded last.
    for (const p of [...profiles.filter((p) => p !== preferred), preferred]) {
      if (local[p].ready || local[p].bytes !== 0) continue
      if (p !== model) closeEngine()
      model = p
      message('Checking saved ' + nameOf(p) + ' on this device…')
      try {
        await reader().verifyCPU()
        await confirm(p)
      } catch {
        closeEngine()
      }
    }
    saved = await status()
    choose(
      linked || saved[preferred].ready
        ? preferred
        : profiles.find((m) => saved[m].ready) || (saved[preferred].partial ? preferred : 'tiny')
    )
    if (installed) {
      pendingGPU = await probe
      warm()
    }
  } catch (err) {
    warn(err.message)
    $('connection').textContent = 'Setup unavailable'
    message('Reload this page when connected to retry.')
    run.disabled = false
    $('runText').textContent = 'Retry setup'
    run.onclick = () => location.reload()
  }
}
init()
