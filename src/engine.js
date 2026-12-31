import { graphs, unpack, expandFlash } from './graphs.js'
import { restore } from './overlay.js'
import { hardwareAdapter } from './acceleration.js'

// Share weights across the two graph formats. Each worker owns one
// runtime so a failed WebGPU session can be replaced without sharing state.
export async function openEngine(backend, threads) {
  const gpu = backend === 'webgpu'
  const ort = gpu ? await import('/gpu/ort.webgpu.min.mjs') : await import('/ort/ort.wasm.min.mjs')
  if (gpu) {
    const device = await hardwareAdapter()
    if (!device) throw Error('Hardware WebGPU unavailable')
    ort.env.webgpu.adapter = device.adapter
  }
  ort.env.wasm.wasmPaths = new URL(gpu ? '/gpu/' : '/ort/reduced/', self.location.origin).href
  ort.env.wasm.numThreads = gpu ? 1 : threads
  ort.env.wasm.proxy = false
  ort.env.logLevel = 'error'
  let failed = false
  let device
  async function session(name) {
    const path = graphs[name]
    if (!path) throw Error('Unknown graph')
    const response = await fetch(path)
    if (!response.ok) throw Error('Download the model before scanning.')
    const buffer = await response.arrayBuffer()
    let bytes = new Uint8Array(buffer)
    if (gpu) {
      const patch = await fetch('/gpu/' + name + '.bin')
      if (!patch.ok) throw Error('GPU files missing')
      bytes = restore(bytes, new Uint8Array(await patch.arrayBuffer()))
    } else if (path.endsWith('.uvq')) bytes = expandFlash(buffer)
    else if (path.endsWith('.uvp')) bytes = unpack(buffer)
    const net = await ort.InferenceSession.create(bytes, {
      executionProviders: [backend],
      graphOptimizationLevel: gpu ? 'all' : 'disabled'
    })
    if (gpu && !device) {
      device = await ort.env.webgpu.device
      if (!device) throw Error('GPU initialization failed')
      device.lost.then(() => { failed = true })
      device.addEventListener('uncapturederror', () => { failed = true })
    }
    return net
  }
  function forward(net, shape) {
    return async (data) => {
      if (failed) throw Error('GPU unavailable')
      const tensor = new ort.Tensor('float32', data, shape)
      const output = await net.run({ [net.inputNames[0]]: tensor })
      if (failed) throw Error('GPU unavailable')
      return output[net.outputNames[0]]
    }
  }
  return { session, forward }
}
