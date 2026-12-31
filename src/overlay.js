// UVG1 reconstructs the ONNX graph from the two SHA-verified cache entries.
// Copy ranges are expressed as (source, destination, length) in bytes.
export function restore(base, patch) {
  const view = new DataView(patch.buffer, patch.byteOffset, patch.byteLength)
  if (patch.length < 12 || view.getUint32(0, true) !== 0x31475655) throw Error('Invalid GPU graph')
  const length = view.getUint32(4, true)
  const count = view.getUint32(8, true)
  let src = 12 + 12 * count, dest = 0
  if (!length || length > 80 * 1024 * 1024 || src > patch.length) throw Error('Invalid GPU graph size')
  const result = new Uint8Array(length)
  for (let i = 0; i < count; i++) {
    const start = view.getUint32(12 + 12 * i, true)
    const offset = view.getUint32(16 + 12 * i, true)
    const n = view.getUint32(20 + 12 * i, true)
    const gap = offset - dest
    if (gap < 0 || src + gap > patch.length || offset + n > length || start + n > base.length)
      throw Error('Invalid GPU graph span')
    result.set(patch.subarray(src, src + gap), dest)
    result.set(base.subarray(start, start + n), offset)
    src += gap
    dest = offset + n
  }
  if (patch.length - src !== length - dest) throw Error('Incomplete GPU graph')
  result.set(patch.subarray(src), dest)
  return result
}
