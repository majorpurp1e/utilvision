import { openEngine } from './engine.js'
import { recognize } from './pipeline.js'
import { fromRGBA } from './pixels.js'
import { cpuThreads, hardwareAdapter } from './acceleration.js'
import { detectorFor } from './graphs.js'

let detector, reader, profile, engine, backend, threads

async function handle({ type, model, image, mode }) {
  if (type === 'probe') return (await hardwareAdapter())?.level || null
  if (type === 'load') {
    if (!['full', 'tiny', 'flash'].includes(model)) throw Error('Unknown model')
    if (model === 'flash' && mode === 'webgpu') throw Error('Flash requires WASM')
    if (profile && profile !== model) throw Error('Start a new worker for this reader')
    if (!engine) {
      backend = mode === 'webgpu' ? mode : 'wasm'
      threads = backend === 'webgpu' ? 1 : cpuThreads(mode)
      engine = await openEngine(backend, threads)
    }
    detector ??= await engine.session(detectorFor(model))
    reader ??= await engine.session(model)
    profile = model
    return { model, threads, backend }
  }
  if (!reader || model !== profile) throw Error('Select a downloaded reader first')
  const result = await recognize(
    fromRGBA(image),
    engine.forward(detector, [1, 3, 640, 640]),
    engine.forward(reader, [1, 3, 96, 320]),
    model === 'flash'
  )
  return { ...result, model, threads, backend }
}

let pending = Promise.resolve()
self.onmessage = ({ data }) => {
  pending = pending.then(async () => {
    try {
      const result = await handle(data)
      self.postMessage({ id: data.id, result }, result.crop ? [result.crop.rgb.buffer] : [])
    } catch (err) {
      self.postMessage({ id: data.id, error: String(err.message || err) })
    }
  })
}
