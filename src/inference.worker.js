import * as ort from '/ort/ort.wasm.min.mjs'
import { recognize } from './pipeline.js'
import { fromRGBA } from './pixels.js'
import { graphs, unpack } from './graphs.js'

ort.env.wasm.wasmPaths = new URL('/ort/reduced/', self.location.origin).href
ort.env.wasm.numThreads = self.crossOriginIsolated && navigator.hardwareConcurrency >= 4 ? 2 : 1
ort.env.wasm.proxy = false
ort.env.logLevel = 'error'

let detector, reader, profile
async function session(file) {
  const path = graphs[file]
  const response = await fetch(path)
  if (!response.ok) throw Error('Download the model before scanning.')
  const buffer = await response.arrayBuffer()
  const bytes = path.endsWith('.uvp') ? unpack(buffer) : new Uint8Array(buffer)
  // These ORT graphs were optimized ahead of time for the reduced WASM build.
  return ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'disabled'
  })
}
function forward(net, shape) {
  return async (data) => {
    const tensor = new ort.Tensor('float32', data, shape)
    const output = await net.run({ [net.inputNames[0]]: tensor })
    return output[net.outputNames[0]]
  }
}

async function handle({ type, model, image }) {
  if (type === 'load') {
    if (!['full', 'tiny'].includes(model)) throw Error('Unknown model')
    detector ??= await session('display')
    if (model !== profile) {
      if (reader) await reader.release()
      reader = null
      profile = null
      reader = await session(model)
      profile = model
    }
    return { model, threads: ort.env.wasm.numThreads }
  }
  if (!reader || model !== profile) throw Error('Select a downloaded reader first')
  const result = await recognize(
    fromRGBA(image),
    forward(detector, [1, 3, 640, 640]),
    forward(reader, [1, 3, 96, 320])
  )
  return { ...result, model }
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
