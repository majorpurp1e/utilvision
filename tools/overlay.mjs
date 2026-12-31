// Encode the public ONNX graph as literal bytes and ranges copied from the
// corresponding offline asset. Reuse trained weights across both runtimes.
export function overlay(base, source) {
  const positions = new Map()
  // Sample the base every 128 bytes. Verify all matches byte for byte.
  for (let i = 0; i + 32 <= base.length; i += 128) {
    const word = base.readUInt32LE(i)
    if (word) positions.set(word, i)
  }
  const spans = []
  const data = []
  let last = 0
  for (let i = 0; i + 32 <= source.length;) {
    let start = positions.get(source.readUInt32LE(i))
    if (start === undefined ||
        !base.subarray(start, start + 32).equals(source.subarray(i, i + 32))) {
      i++
      continue
    }
    while (start && i > last && base[start - 1] === source[i - 1]) {
      start--
      i--
    }
    let n = 32
    while (start + n < base.length && i + n < source.length && base[start + n] === source[i + n]) n++
    data.push(source.subarray(last, i))
    spans.push([start, i, n])
    i += n
    last = i
  }
  const header = Buffer.alloc(12 + spans.length * 12)
  header.write('UVG1')
  header.writeUInt32LE(source.length, 4)
  header.writeUInt32LE(spans.length, 8)
  spans.forEach((span, i) => span.forEach((v, j) => header.writeUInt32LE(v, 12 + i * 12 + j * 4)))
  return Buffer.concat([header, ...data, source.subarray(last)])
}
