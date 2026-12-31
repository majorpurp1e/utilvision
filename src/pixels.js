// Interleaved RGB input. Keep all crop coordinates in the oriented source frame.
export function round(x) {
  const n = Math.floor(x)
  return x - n === 0.5 ? n + (n & 1) : Math.round(x)
}

export function region(im, box, px = 0, py = 0) {
  const [l, t, r, b] = box
  const dx = (r - l) * px,
    dy = (b - t) * py
  return [
    Math.max(0, round((l - dx) * im.w)),
    Math.max(0, round((t - dy) * im.h)),
    Math.min(im.w, round((r + dx) * im.w)),
    Math.min(im.h, round((b + dy) * im.h))
  ]
}

export function fromRGBA({ width: w, height: h, data }) {
  const rgb = new Uint8Array(w * h * 3)
  for (let s = 0, d = 0; s < data.length; s += 4) {
    rgb[d++] = data[s]
    rgb[d++] = data[s + 1]
    rgb[d++] = data[s + 2]
  }
  return { w, h, rgb }
}

// Half-pixel coordinates and fixed-point weights match the uint8 training pipeline.
function weights(size, out, horizontal) {
  const table = new Int32Array(out * 3)
  for (let i = 0; i < out; ++i) {
    const p = Math.fround((i + 0.5) * (size / out) - 0.5)
    const left = Math.floor(p)
    const f = horizontal && (left < 0 || left >= size - 1) ? 0 : p - left
    table[i * 3] = Math.max(0, left)
    table[i * 3 + 1] = Math.min(size - 1, left + 1)
    table[i * 3 + 2] = round(f * 2048)
  }
  return table
}

export function resize(im, rect, w, h, area = false) {
  const [l, t, r, b] = rect,
    sw = r - l,
    sh = b - t
  if (sw <= 0 || sh <= 0 || !w || !h) throw Error('Empty image region')
  const rgb = new Uint8Array(w * h * 3)
  const src = im.rgb
  if (sw === w && sh === h) {
    for (let y = 0; y < h; y++) {
      const i = ((t + y) * im.w + l) * 3
      rgb.set(src.subarray(i, i + w * 3), y * w * 3)
    }
  } else if (area && sw >= w && sh >= h) {
    const sx = sw / w,
      sy = sh / h
    for (let y = 0, j = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const x0 = x * sx,
          x1 = (x + 1) * sx,
          y0 = y * sy,
          y1 = (y + 1) * sy
        let red = 0,
          green = 0,
          blue = 0
        for (let v = Math.floor(y0); v < y1 && v < sh; v++) {
          const wy = Math.min(y1, v + 1) - Math.max(y0, v)
          for (let u = Math.floor(x0); u < x1 && u < sw; u++) {
            const k = wy * (Math.min(x1, u + 1) - Math.max(x0, u))
            const i = ((t + v) * im.w + l + u) * 3
            red += src[i] * k
            green += src[i + 1] * k
            blue += src[i + 2] * k
          }
        }
        rgb[j++] = round(red / (sx * sy))
        rgb[j++] = round(green / (sx * sy))
        rgb[j++] = round(blue / (sx * sy))
      }
  } else {
    const wx = weights(sw, w, true),
      wy = weights(sh, h, false)
    for (let y = 0, j = 0; y < h; y++) {
      const a = ((t + wy[3 * y]) * im.w + l) * 3,
        b = ((t + wy[3 * y + 1]) * im.w + l) * 3
      const f = wy[3 * y + 2],
        e = 2048 - f
      for (let x = 0; x < 3 * w; x += 3) {
        const u = wx[x] * 3,
          v = wx[x + 1] * 3,
          q = wx[x + 2],
          p = 2048 - q
        for (let c = 0; c < 3; c++) {
          const top = (src[a + u + c] * p + src[a + v + c] * q) >> 4
          const bottom = (src[b + u + c] * p + src[b + v + c] * q) >> 4
          rgb[j++] = (((e * top) >> 16) + ((f * bottom) >> 16) + 2) >> 2
        }
      }
    }
  }
  return { w, h, rgb }
}

export function detectorInput(im, rect) {
  const sw = rect[2] - rect[0],
    sh = rect[3] - rect[1],
    s = 640 / Math.max(sw, sh)
  const w = Math.max(1, round(sw * s)),
    h = Math.max(1, round(sh * s))
  const x = (640 - w) >> 1,
    y = (640 - h) >> 1,
    plane = 640 * 640
  const buffer = new Float32Array(3 * plane).fill(114 / 255)
  const { rgb } = resize(im, rect, w, h)
  for (let v = 0, i = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const p = 640 * (v + y) + x + u
      buffer[p] = rgb[i++] / 255
      buffer[p + plane] = rgb[i++] / 255
      buffer[p + 2 * plane] = rgb[i++] / 255
    }
  return { buffer, x, y, w, h }
}

export function readerInput(crop) {
  const w = Math.min(320, Math.ceil((96 * crop.w) / crop.h))
  const { rgb } = resize(crop, [0, 0, crop.w, crop.h], w, 96)
  const buf = new Float32Array(3 * 96 * 320)
  for (let y = 0, i = 0; y < 96; y++)
    for (let x = 0; x < w; x++) {
      const p = y * 320 + x
      for (let c = 2; c >= 0; c--) buf[p + c * 96 * 320] = Math.fround(rgb[i++] / 127.5) - 1
    }
  return buf
}
