import { fasterGPU } from './acceleration.js'

// One engine per worker. A failed GPU or a cancelled warmup cannot take
// down a WASM scan that is already in progress.
export function openWorker(model, mode) {
  const worker = new Worker('/src/inference.worker.js', { type: 'module', name: 'uv-' + mode })
  const pending = new Map()
  let id = 0, closed = false, loaded

  function close(error = Error('Reader closed')) {
    if (closed) return
    closed = true
    worker.terminate()
    for (const call of pending.values()) call.reject(error)
    pending.clear()
  }
  worker.onerror = worker.onmessageerror = () => close(Error('Worker failed'))
  worker.onmessage = ({ data }) => {
    const call = pending.get(data.id)
    if (!call) return
    pending.delete(data.id)
    if (data.error) call.reject(Error(data.error))
    else call.resolve(data.result)
  }
  function request(type, image, timeout = mode === 'webgpu' ? 30000 : 90000) {
    if (closed) return Promise.reject(Error('Reader closed'))
    const seq = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(Error('Reader timed out')), timeout)
      pending.set(seq, {
        resolve(value) { clearTimeout(timer); resolve(value) },
        reject(error) { clearTimeout(timer); reject(error) }
      })
      // A GPU scan keeps one copy for a same-frame offline retry.
      const transfer = image && mode !== 'webgpu' ? [image.data.buffer] : []
      try {
        worker.postMessage({ type, image, model, mode, id: seq }, transfer)
      } catch (err) {
        close(err)
      }
    })
  }
  return {
    close,
    probe: () => request('probe', null, 3500),
    async scan(image) {
      loaded ??= request('load')
      await loaded
      return request('scan', image)
    }
  }
}

export async function probeGPU() {
  if (!navigator.gpu || !self.isSecureContext) return null
  let worker
  try {
    worker = openWorker(null, 'probe')
    return await worker.probe()
  } catch {
    return null
  } finally {
    worker?.close()
  }
}

export async function referenceImage() {
  const sample = new Image()
  sample.src = '/examples/round.png'
  await sample.decode()
  const canvas = document.createElement('canvas')
  canvas.width = sample.naturalWidth
  canvas.height = sample.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(sample, 0, 0)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

export async function checkReference(worker, image) {
  const result = await worker.scan(image)
  if (result.reading !== '00037') throw Error('Reference check failed')
  return result.totalMs
}

// Own a single model and engine choice for the lifetime of this session.
// No user photos are used for calibration. The only persisted value is a
// timing from the bundled reference, keyed by build, model and CPU setting.
export function createSession({ model, mode, cpu, serial, build, changed, spawn = openWorker, fixture = referenceImage }) {
  const auto = mode === 'hybrid'
  const key = ['uv-speed', model, cpu].join('-')
  let cpuMs, gpuMs, wasm, gpu, warming, timer, busy = false, closed = false
  let phase = 'idle'
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (saved?.build === build && Number.isFinite(saved.ms) && saved.ms > 0) cpuMs = saved.ms
  } catch {}

  function update(value) {
    phase = value
    if (!closed) changed({ phase, cpuMs, gpuMs })
  }
  function cpuWorker() {
    if (closed) throw Error('Reader closed')
    return wasm ??= spawn(model, cpu)
  }
  function freeCPU() {
    wasm?.close()
    wasm = null
  }
  function freeGPU() {
    gpu?.close()
    gpu = null
    warming = null
  }
  function fail() {
    freeGPU()
    update('failed')
  }
  async function verifyCPU() {
    const image = await fixture()
    await checkReference(cpuWorker(), image)
    if (closed) throw Error('Reader closed')
  }
  async function prepareGPU() {
    const job = {}
    warming = job
    try {
      // Use a warm reference on both backends. The CPU is usually already
      // warm from installation or the first real scan. A saved result avoids
      // loading WASM at all if the GPU can start before the next visit's scan.
      if (auto && !cpuMs) {
        update('checking')
        if (!wasm) {
          const first = await fixture()
          if (warming !== job) return
          await checkReference(cpuWorker(), first)
        }
        const sample = await fixture()
        if (warming !== job) return
        const ms = await checkReference(cpuWorker(), sample)
        if (warming !== job) return
        cpuMs = ms
        try { localStorage.setItem(key, JSON.stringify({ build, ms })) } catch {}
      }
      const image = await fixture()
      if (warming !== job) return
      if (serial || !auto) freeCPU()
      update('warming')
      gpu = spawn(model, 'webgpu')
      // Compile both graphs using a known photo before timing a repeat pass.
      await checkReference(gpu, image)
      if (warming !== job) return
      gpuMs = await checkReference(gpu, image)
      if (warming !== job) return
      if (auto && !fasterGPU(cpuMs, gpuMs)) {
        freeGPU()
        update('slower')
      } else {
        warming = null
        if (!busy) freeCPU()
        update('ready')
      }
    } catch {
      if (warming === job) fail()
    }
  }
  function schedule(live = false) {
    if (closed || !auto || phase !== 'idle' || busy || timer || document.hidden) return
    // On a single-worker phone leave continuous scanning uninterrupted.
    // An idle gap after stopping the camera can finish the GPU check.
    if (live && serial) return
    timer = setTimeout(() => {
      timer = null
      if (!closed && !busy && !document.hidden) prepareGPU()
    }, serial ? 850 : 300)
  }
  function suspend() {
    clearTimeout(timer)
    timer = null
    if (warming && auto) {
      if (!cpuMs) freeCPU()
      freeGPU()
      update('idle')
    }
  }
  async function scan(image, { cpuOnly = false, live = false } = {}) {
    if (closed) throw Error('Reader closed')
    // Never queue a user's frame behind GPU setup. On a memory-constrained
    // device interrupt the background job and restart it in the next idle gap.
    if (auto && (serial || (!cpuMs && !live))) suspend()
    busy = true
    try {
      if (!cpuOnly && mode === 'webgpu' && phase === 'idle') await prepareGPU()
      if (!cpuOnly && phase === 'ready') {
        try {
          return await gpu.scan(image)
        } catch (error) {
          if (closed) throw error
          fail()
        }
      }
      return await cpuWorker().scan(image)
    } finally {
      busy = false
      if (phase === 'ready') freeCPU()
    }
  }
  function close() {
    closed = true
    suspend()
    freeCPU()
    freeGPU()
  }
  return { scan, verifyCPU, schedule, suspend, close, get phase() { return phase } }
}
