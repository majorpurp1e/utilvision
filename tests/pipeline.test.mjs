import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decode, locate, selectCrop, recognize } from '../src/pipeline.js'
import { readerInput, detectorInput, fromRGBA, round, region } from '../src/pixels.js'

function sequence(ids, prob = 1) {
  const data = new Float32Array(ids.length * 12)
  ids.forEach((c, i) => (data[i * 12 + c] = prob))
  return decode({ data, dims: [1, ids.length, 12] })
}
test('CTC keeps zeros, separated repeats and decimal points', () => {
  assert.equal(sequence([1, 1, 0, 1, 4, 11, 8]).reading, '003.7')
  assert.equal(sequence([2, 2, 2, 3, 4]).reading, '123')
  assert.throws(() => decode({ dims: [1, 40, 11] }), /Incompatible reader/)
})
test('a rejected output cannot become a reading', () => {
  assert.deepEqual(sequence([0, 0, 0]), { raw: '', reading: '', confidence: 0 })
  for (const ids of [
    [1, 2],
    [11, 1, 2, 3],
    [2, 3, 4, 11],
    [1, 11, 1, 11, 2]
  ])
    assert.equal(sequence(ids).reading, '')
  assert.equal(sequence([1, 2, 3], 0.49).reading, '')
  assert.equal(sequence([1, 2, 3], 0.5).reading, '012')
})
test('letterboxing and OCR use different channel order, padding and scale', () => {
  const im = fromRGBA({ width: 2, height: 1, data: [255, 0, 0, 255, 255, 0, 0, 255] })
  const net = detectorInput(im, [0, 0, 2, 1])
  assert.deepEqual([net.w, net.h, net.x, net.y], [640, 320, 0, 160])
  assert.equal(net.buffer[0], Math.fround(114 / 255))
  assert.equal(net.buffer[160 * 640], 1)
  assert.equal(net.buffer[160 * 640 + 2 * 640 * 640], 0)
  const rec = readerInput(im)
  assert.deepEqual([rec[0], rec[2 * 96 * 320], rec[192]], [-1, 1, 0])
  assert.equal(rec.length, 3 * 96 * 320)
  assert.deepEqual([0.5, 1.5, 2.5, 3.5].map(round), [0, 2, 2, 4])
  assert.deepEqual(region(im, [0, 0, 1, 1], 0.4, 0.5), [0, 0, 2, 1])
})
const im = { w: 32, h: 32, rgb: new Uint8Array(32 * 32 * 3) }
test('only Flash skips zoom for a strong, contained row wider than 40% of the display', async () => {
  const route = (flash, width, x = 320, score = 0.5) => locate(im, async () => ({
    dims: [1, 6, 2], data: [320, x, 320, 320, 400, width, 200, 60, 0.9, 0, 0, score]
  }), flash)
  assert.equal((await route(true, 220)).passes, 1)
  assert.equal((await route(true, 220)).route, 'fast')
  assert.ok((await route(false, 220)).passes > 1)
  assert.ok((await route(true, 160)).passes > 1)
  assert.ok((await route(true, 220, 430)).passes > 1)
  assert.ok((await route(true, 220, 320, 0.49)).passes > 1)
})
test('reject legacy one-class detectors and skip OCR on backgrounds', async () => {
  await assert.rejects(
    locate(im, async () => ({ data: [], dims: [1, 5, 1] })),
    /two-class/
  )
  const result = await recognize(
    im,
    async () => ({ dims: [1, 6, 1], data: [320, 320, 90, 30, 0.01, 0.001] }),
    () => assert.fail('OCR called')
  )
  assert.equal(result.reading, '')
  assert.equal(result.confidence, 0)
  assert.equal(result.passes, 6)
  assert.equal(result.crop, null)
})
test('only cover a prefix supported by a digit row, leaving the source intact', () => {
  const sample = {
    w: 200,
    h: 60,
    rgb: Uint8Array.from({ length: 200 * 60 * 3 }, (_, i) => Math.floor(i / 3) % 200)
  }
  const boxes = { lcd: [0.1, 0.2, 0.9, 0.8], field: [0.4, 0.25, 0.8, 0.7] }
  const original = sample.rgb.slice()
  const masked = selectCrop(sample, { ...boxes, score: 0.7 })
  const untouched = selectCrop(sample, { ...boxes, score: 0.1 })
  assert.deepEqual(sample.rgb, original)
  assert.equal(masked.rgb[0], masked.rgb[30])
  assert.notEqual(masked.rgb[0], untouched.rgb[0])
  assert.equal(masked.rgb.at(-1), untouched.rgb.at(-1))
})
