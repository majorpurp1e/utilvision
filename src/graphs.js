export const graphs = {
  display: '/weights/display.uvp',
  flashDisplay: '/weights/flash-display.uvq',
  flash: '/weights/flash.uvq',
  tiny: '/weights/tiny.uvp',
  full: '/weights/full.ort'
}

export const detectorFor = (model) => model === 'flash' ? 'flashDisplay' : 'display'

// UVQ1 replaces selected FP32 tensors with one FP32 scale per 64 signed
// bytes. Offsets name the original ORT byte positions, lengths count weights.
export function expandFlash(buffer) {
  const input = new Uint8Array(buffer)
  const meta = new DataView(buffer)
  if (input.length < 12 || meta.getUint32(0, true) !== 0x31515655) throw Error('Invalid Flash graph')
  const length = meta.getUint32(4, true)
  const count = meta.getUint32(8, true)
  let from = 12 + count * 8, pos = 0
  if (!length || length % 4 || length > 16 * 1024 * 1024 || !count || count > 4096 || from > input.length)
    throw Error('Invalid Flash graph size')
  const bytes = new Uint8Array(length)
  const floats = new Float32Array(bytes.buffer)
  for (let i = 0; i < count; i++) {
    const start = meta.getUint32(12 + 8 * i, true)
    const n = meta.getUint32(16 + 8 * i, true)
    const scaleBytes = n / 16
    if (start < pos || start % 4 || !n || n % 64 || start + n * 4 > length ||
        from + start - pos + scaleBytes + n > input.length) throw Error('Malformed Flash tensor')
    bytes.set(input.subarray(from, from + start - pos), pos)
    from += start - pos
    const scales = new Float32Array(buffer, from, n / 64)
    const codes = new Int8Array(buffer, from + scaleBytes, n)
    for (let j = 0; j < n; j++) floats[start / 4 + j] = codes[j] * scales[j >>> 6]
    from += scaleBytes + n
    pos = start + n * 4
  }
  if (input.length - from !== length - pos) throw Error('Truncated Flash graph')
  bytes.set(input.subarray(from), pos)
  return bytes
}

// UVP1 stores tensor spans in FP16 only when expansion restores every FP32 byte.
// The header gives the ORT byte length followed by (offset, length) entries.
export function unpack(buffer) {
  const input = new Uint8Array(buffer)
  const meta = new DataView(buffer)
  if (input.length < 12 || meta.getUint32(0, true) !== 0x31505655) throw Error('Invalid packed graph')
  const length = meta.getUint32(4, true)
  const count = meta.getUint32(8, true)
  let from = 12 + count * 8
  if (!length || length % 4 || length > 80 * 1024 * 1024 || count > 4096 || from > input.length)
    throw Error('Invalid graph size')
  const bytes = new Uint8Array(length)
  const floats = new Float32Array(bytes.buffer)
  // A lookup table also works in browsers without Float16Array.
  const lut = new Float32Array(65536)
  for (let i = 0; i < lut.length; i++) {
    const exponent = (i >>> 10) & 31, fraction = i & 1023
    lut[i] = (i & 32768 ? -1 : 1) * (exponent ? (1024 + fraction) * 2 ** (exponent - 25) : fraction * 2 ** -24)
  }
  let pos = 0
  for (let i = 0; i < count; i++) {
    const start = meta.getUint32(12 + i * 8, true)
    const size = meta.getUint32(16 + i * 8, true)
    if (start < pos || start + size > length || (start | size) & 3 || from + start - pos + size / 2 > input.length)
      throw Error('Malformed tensor span')
    bytes.set(input.subarray(from, from + start - pos), pos)
    from += start - pos
    const half = new Uint16Array(buffer, from, size / 4)
    for (let j = 0; j < half.length; j++) floats[start / 4 + j] = lut[half[j]]
    pos = start + size
    from += size / 2
  }
  if (input.length - from !== length - pos) throw Error('Truncated graph')
  bytes.set(input.subarray(from), pos)
  return bytes
}
