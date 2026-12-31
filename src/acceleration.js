export function cpuThreads(mode, isolated = self.crossOriginIsolated, cores = navigator.hardwareConcurrency) {
  if (mode === 'wasm1' || !isolated || !(cores >= 4)) return 1
  if (mode === 'wasm2') return 2
  return cores >= 8 || mode === 'wasm4' ? 4 : 2
}

export function engineLabel(mode) {
  if (mode === 'hybrid') return 'Hybrid · Auto'
  if (mode === 'webgpu') return 'WebGPU'
  const n = cpuThreads(mode)
  return 'WASM · ' + n + (n === 1 ? ' thread' : ' threads')
}

export function gpuMode(mode) {
  return mode === 'hybrid' || mode === 'webgpu'
}

// Probe inside the same kind of dedicated worker that owns inference. Some
// Android GPUs can expose a restricted adapter through the compatibility API.
export async function hardwareAdapter(gpu = navigator.gpu) {
  if (!gpu?.requestAdapter) return null
  for (const options of [{ powerPreference: 'high-performance' }, { featureLevel: 'compatibility' }]) {
    try {
      const adapter = await gpu.requestAdapter(options)
      if (adapter && !adapter.info?.isFallbackAdapter && !adapter.isFallbackAdapter)
        return { adapter, level: options.featureLevel || 'core' }
    } catch {
      // A driver may reject the first request or not implement compatibility.
    }
  }
  return null
}

export function devicePolicy(memory, coarse, model) {
  // deviceMemory is a coarse hint and is absent on some mobile browsers.
  // Avoid two resident models on smaller phones, especially with Full.
  return {
    hybrid: !(memory && memory <= 2),
    serial: !!(memory && memory <= 4) || (coarse && (!memory || model === 'full'))
  }
}

export function fasterGPU(cpuMs, gpuMs) {
  // Avoid switching on tiny differences caused by scheduling noise.
  return Number.isFinite(cpuMs) && gpuMs > 0 && gpuMs < cpuMs * 0.9
}
