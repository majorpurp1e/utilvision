import { connect, status, prepare, confirm, profiles, formatSize, remove, version } from './storage.js'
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
let model = 'tiny',
  saved,
  source = examples[0],
  worker,
  active,
  cancel,
  blobURL
const camera = cameraFor(video)
let stream = false,
  continuous = false,
  loop,
  queuedScan
let epoch = 0,
  busy = false,
  reading = '',
  sessionId = 0,
  callId = 0
const replies = new Map()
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
  for (const m of profiles) {
    $(m).setAttribute('aria-pressed', String(model === m))
    $(m).disabled = !!cancel
  }
  const info = saved?.[model],
    online = navigator.onLine
  const ready = info?.ready
  $('connection').textContent = !saved
    ? 'Checking device…'
    : ready
      ? 'Ready offline'
      : online
        ? 'Manage downloads'
        : 'Offline'
  $('statusBtn').classList.toggle('online', !!ready)
  $('modelDetail').textContent =
    model === 'tiny' ? 'Compact reader for everyday scans.' : 'Our strongest model on development photos.'
  $('size').textContent = ready ? 'Saved · v2.1' : info ? formatSize(info.bytes) : ''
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
            : (info.partial ? 'Repair ' : 'Download ') + nameOf(model)
  downloadIcon.style.display = ready || busy ? 'none' : ''
  run.disabled = !info || (busy && !continuous) || (!online && !!info?.bytes)
  if (continuous) $('runText').textContent = 'Stop live scan'
  $('manage').disabled = $('statusBtn').disabled = !info || !!cancel
  $('transfer').hidden = !cancel
  $('scanning').hidden = !busy || !!cancel
  $('zoom').hidden = !!stream
  $('live').disabled = !!stream
}
function promptForModel() {
  if (!saved) return
  if (saved[model].ready) message('Ready offline. Run a scan or choose a different photo.')
  else if (!navigator.onLine && saved[model].bytes)
    message('Choose a saved model or reconnect to download this one.')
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
  sessionId++
  worker?.terminate()
  worker = active = null
  for (const { reject } of replies.values()) reject(Error('Reader closed'))
  replies.clear()
}
function request(payload) {
  if (!worker) {
    const w = new Worker('/src/inference.worker.js', { type: 'module' })
    worker = w
    w.onmessage = ({ data }) => {
      const call = replies.get(data.id)
      if (!call) return
      replies.delete(data.id)
      if (data.error) call.reject(Error(data.error))
      else call.resolve(data.result)
    }
    w.onerror = () => {
      if (w === worker) closeEngine()
    }
  }
  const id = ++callId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (replies.has(id)) closeEngine()
    }, 90000)
    replies.set(id, {
      resolve: (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      }
    })
    worker.postMessage({ ...payload, model, id }, payload.image ? [payload.image.data.buffer] : [])
  })
}
async function activate() {
  if (active === model) return
  const generation = sessionId,
    desired = model
  const r = await request({ type: 'load' })
  if (generation === sessionId && r.model === desired) active = desired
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
  $('resultModel').textContent = nameOf(data.model) + ' · v2.1'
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
    message(active === model ? 'Reading on this device…' : 'Starting ' + nameOf(model) + '…')
    await activate()
    if (token !== epoch) return
    const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    const result = await request({ type: 'scan', image })
    if (token !== epoch) return
    show(result, canvas)
    message(continuous ? 'Scanning live. Capture to keep a still photo.' : 'Completed on this device.')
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
    if (continuous && stream) loop = setTimeout(scan, 500)
    else if (queuedScan === epoch) {
      queuedScan = null
      scan()
    }
  }
}
async function verifyReader() {
  await activate()
  const fixture = new Image()
  fixture.src = '/examples/round.png'
  await fixture.decode()
  const canvas = getImage(fixture)
  const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  const check = await request({ type: 'scan', image })
  if (check.reading !== examples[0][2])
    throw Error('This browser failed the example check. Try another browser.')
}
async function install() {
  const controller = new AbortController()
  cancel = controller
  busy = true
  warn()
  refresh()
  $('progress').value = 0
  try {
    await prepare(
      model,
      (n, total) => {
        $('progress').value = n / total
        message(formatSize(n) + ' of ' + formatSize(total) + ' · Keep this tab open')
      },
      controller.signal
    )
    message('Checking the reader on this device…')
    controller.signal.throwIfAborted()
    await verifyReader()
    controller.signal.throwIfAborted()
    await confirm(model)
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
run.onclick = async () => {
  if (continuous) {
    stopCamera()
    resetResult()
    return
  }
  if (!saved[model].ready && !(await install())) return
  await scan()
}
$('cancel').onclick = () => {
  cancel?.abort()
  closeEngine()
}

function choose(m) {
  if (cancel || !saved) return
  epoch++
  resetResult()
  warn()
  if (busy) closeEngine()
  stopCamera()
  model = m
  if (saved[model].ready) memory.save(model)
  promptForModel()
  refresh()
}
for (const m of profiles) $(m).onclick = () => choose(m)

function stopCamera() {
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
  if (document.hidden && stream) {
    stopCamera()
    resetResult()
  }
})
window.addEventListener('pagehide', () => {
  stopCamera()
  closeEngine()
})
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
  $('storageInfo').textContent = 'Shared detector and examples · Build ' + version()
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
    const local = await connect()
    const last = memory.read()
    const preferred = profiles.includes(last) ? last : 'tiny'
    // Recheck updated, fully cached graphs offline. The active reader is loaded last.
    for (const p of [...profiles.filter((p) => p !== preferred), preferred]) {
      if (local[p].ready || local[p].bytes !== 0) continue
      model = p
      message('Checking saved ' + nameOf(p) + ' on this device…')
      try {
        await verifyReader()
        await confirm(p)
      } catch {
        closeEngine()
      }
    }
    saved = await status()
    choose(
      saved[preferred].ready
        ? preferred
        : profiles.find((m) => saved[m].ready) || (saved[preferred].partial ? preferred : 'tiny')
    )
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
