import { region, resize, round, detectorInput, readerInput } from './pixels.js'

const area = (b) => (b ? Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]) : 0)
function overlap(a, b) {
  if (!a || !b) return 0
  return area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])])
}
const supports = (lcd, row) => !!area(row) && overlap(lcd, row) >= 0.7 * area(row)
function same(a, b) {
  const i = overlap(a, b)
  return i > 0 && i >= 0.35 * (area(a) + area(b) - i)
}
const clip = (v) => Math.min(1, Math.max(0, v))

function decodeBoxes(im, rect, pad, output) {
  const [l, t, r, b] = rect,
    { x, y, w, h } = pad
  const { data, dims } = output,
    n = dims[2]
  if (dims[0] !== 1 || dims[1] !== 6 || !n || data.length !== n * 6)
    throw Error('Incompatible two-class detector')
  function proposal(channel, j) {
    const cx = data[j] - x,
      cy = data[n + j] - y,
      rx = data[2 * n + j] / 2,
      ry = data[3 * n + j] / 2
    const box = [
      (clip((cx - rx) / w) * (r - l) + l) / im.w,
      (clip((cy - ry) / h) * (b - t) + t) / im.h,
      (clip((cx + rx) / w) * (r - l) + l) / im.w,
      (clip((cy + ry) / h) * (b - t) + t) / im.h
    ]
    return { box: area(box) ? box : null, p: data[(4 + channel) * n + j] }
  }
  function peak(c) {
    let best = 0
    const s = (4 + c) * n
    for (let i = 1; i < n; i++) if (data[s + i] > data[s + best]) best = i
    return proposal(c, best)
  }
  // Reuse the original tensor for alternate, spatially distinct candidates.
  function alternatives(c, floor) {
    const s = (4 + c) * n
    const indices = []
    for (let i = 0; i < n; i++) if (data[s + i] >= floor) indices.push(i)
    indices.sort((a, b) => data[s + b] - data[s + a])
    const choices = []
    for (const i of indices.slice(0, 80)) {
      const item = proposal(c, i)
      if (item.box && !choices.some((other) => same(other.box, item.box))) choices.push(item)
      if (choices.length === 3) break
    }
    return choices
  }
  const lcd = peak(0),
    row = peak(1)
  return { lcd, row, alternatives, strength: Math.max(lcd.box ? lcd.p : 0, row.box ? row.p : 0) }
}

// Field Paired: find a consistent screen and row before allowing any OCR.
export async function locate(im, run, flash = false) {
  let passes = 0
  async function detect(rect) {
    if (rect[2] <= rect[0] || rect[3] <= rect[1])
      return { lcd: { box: null, p: 0 }, row: { box: null, p: 0 }, strength: 0, alternatives: () => [] }
    passes++
    const pad = detectorInput(im, rect)
    return decodeBoxes(im, rect, pad, await run(pad.buffer))
  }
  const zoom = async (lcd) => {
    if (!lcd) return null
    const { row } = await detect(region(im, lcd, 0.16, 0.16))
    return row.p >= 0.25 && row.box ? row : null
  }
  function answer(route, lcd = null, row = null, digits = false) {
    return { route, lcd: lcd?.box ?? null, field: row?.box ?? null, score: row?.p ?? 0, passes, digits }
  }
  let first = await detect([0, 0, im.w, im.h]),
    threshold = 0.25
  // Flash skips zoom only on a confident, contained, wide digit row.
  if (flash && first.lcd.box && first.row.box && Math.min(first.lcd.p, first.row.p) >= 0.5) {
    const [left, top, right, bottom] = first.lcd.box
    const [x1, y1, x2, y2] = first.row.box
    if (x1 >= left && y1 >= top && x2 <= right && y2 <= bottom && x2 - x1 > 0.4 * (right - left))
      return answer('fast', first.lcd, first.row)
  }
  if (first.strength < threshold) {
    const windows = [
      [0.2, 0.2, 0.8, 0.8],
      [0, 0, 0.55, 0.55],
      [0.45, 0, 1, 0.55],
      [0, 0.45, 0.55, 1],
      [0.45, 0.45, 1, 1]
    ]
    let best = null
    for (const w of windows) {
      const hit = await detect(region(im, w))
      if (!best || hit.strength > best.strength) best = hit
    }
    first = best
    threshold = 0.35
  }
  const screen = first.lcd.p >= threshold ? first.lcd : null
  const direct = first.row.p >= threshold ? first.row : null
  const lcd = screen?.box,
    box = direct?.box
  const refined = (await zoom(lcd)) ?? direct
  const expansion = [
    [1, 2],
    [0.5, 1]
  ]
  if (supports(lcd, refined?.box)) {
    if (refined === direct || area(refined.box) < 0.15 * area(lcd)) {
      for (const pad of expansion) {
        const { lcd: s, row: r } = await detect(region(im, refined.box, ...pad))
        if (
          Math.min(s.p, r.p) >= 0.35 &&
          supports(s.box, r.box) &&
          same(lcd, s.box) &&
          overlap(refined.box, r.box) >= 0.5 * Math.min(area(refined.box), area(r.box))
        )
          return answer('verified_pair', screen, refined)
      }
      return answer('unstable_pair')
    }
    return answer('paired', screen, refined)
  }
  if (supports(lcd, box)) return answer('direct', screen, direct)
  if (box) {
    for (const candidate of first.alternatives(0, threshold)) {
      if (!supports(candidate.box, box)) continue
      const better = await zoom(candidate.box)
      if (supports(candidate.box, better?.box) && same(box, better.box))
        return answer('alternate_lcd', candidate, better)
    }
    for (const pad of expansion.slice().reverse()) {
      const { lcd: s, row: r } = await detect(region(im, box, ...pad))
      if (Math.min(s.p, r.p) >= 0.35 && supports(s.box, r.box) && same(box, r.box))
        return answer('confirmed_digits', s, direct, true)
    }
  } else if (lcd && threshold === 0.25) {
    for (const anchor of first.alternatives(1, 0.01)) {
      const a = await detect(region(im, anchor.box, 0.5, 1))
      if (a.row.p < 0.35 || !same(a.row.box, anchor.box)) continue
      const b = await detect(region(im, anchor.box, 1, 2))
      if (b.row.p < 0.35 || !same(a.row.box, b.row.box)) continue
      for (const s of [screen, b.lcd, a.lcd]) {
        if (s.p >= 0.35 && supports(s.box, b.row.box)) return answer('local_pair', s, b.row, true)
      }
    }
  }
  return answer('no_pair')
}

export function selectCrop(im, d) {
  const { lcd, field } = d
  if (!field || !lcd) return null
  const rect = d.digits ? region(im, field, 0.09, 0.28) : region(im, lcd, 0.08, 0.06)
  const sw = rect[2] - rect[0],
    sh = rect[3] - rect[1]
  if (sw < 1 || sh < 1) return null
  const ratio = Math.min(1, 640 / sw, 192 / sh)
  const h = Math.max(1, round(sh * ratio)),
    w = Math.max(round(2.45 * h), round(sw * ratio))
  const crop = resize(im, rect, w, h, ratio < 1 && sw >= w)
  if (d.digits || d.score < 0.25 || overlap(lcd, field) < 0.78 * area(field)) return crop
  const start = (field[0] - lcd[0]) / (lcd[2] - lcd[0]),
    span = (field[2] - field[0]) / (lcd[2] - lcd[0])
  if (start < 0.15 || start >= 0.62 || span < 0.32 || span > 0.92) return crop
  const k = round((((field[0] - 0.065 * (field[2] - field[0])) * im.w - rect[0]) * w) / sw)
  if (k < 3 || k >= 0.64 * w) return crop
  // Mask adjacent tariff codes with the per-row median of the boundary strip.
  const a = crop.rgb
  for (let y = 0; y < h; y++)
    for (let c = 0; c < 3; c++) {
      const i = (y * w + k) * 3 + c
      const line = [a[i - 6], a[i - 3], a[i], a[i + 3]].sort((x, y) => x - y)
      for (let j = i - k * 3; j < i; j += 3) a[j] = (line[1] + line[2]) >> 1
    }
  return crop
}

export function decode({ data, dims }) {
  if (dims.length !== 3 || dims[0] !== 1 || dims[2] !== 12) throw Error('Incompatible reader')
  let raw = '',
    sum = 0,
    prev = -1
  for (let i = 0; i < data.length; i += 12) {
    let j = 0
    for (let t = 1; t < 12; t++) if (data[i + t] > data[i + j]) j = t
    if (j && j !== prev) {
      raw += '0123456789.'[j - 1]
      sum += data[i + j]
    }
    prev = j
  }
  const confidence = raw.length ? sum / raw.length : 0
  const valid = /^\d+(\.\d+)?$/.test(raw) && raw.replace('.', '').length >= 3 && confidence >= 0.5
  return { raw, confidence, reading: valid ? raw : '' }
}

export async function recognize(im, detector, reader, flash = false) {
  const start = performance.now()
  const d = await locate(im, detector, flash)
  const crop = selectCrop(im, d)
  const mid = performance.now()
  const ocr = crop ? decode(await reader(readerInput(crop))) : { reading: '', raw: '', confidence: 0 }
  const end = performance.now()
  return { ...d, ...ocr, crop, detectMs: mid - start, readMs: end - mid, totalMs: end - start }
}
