// Run on a host with hardware WebGPU. No adapter emulation or GPU flags.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.BASE_URL || 'http://127.0.0.1:4175').origin
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(90000)
  const errors = [], requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  ctx.on('request', (r) => {
    if (!r.url().startsWith('http')) return
    const url = new URL(r.url())
    if (url.origin !== origin || r.method() !== 'GET') errors.push('Unexpected ' + url.origin)
    requests.push(url.pathname)
  })
  const text = (key) => page.textContent('#' + key)
  const ready = async () => {
    await page.waitForFunction(() => document.querySelector('#runText')?.textContent !== 'Preparing…')
    assert.equal(await text('error'), '')
  }
  const scan = async (backend, example = 'round', expected = '00037') => {
    await page.click(example === 'round' ? '#run' : '[data-key="' + example + '"]')
    await page.waitForFunction(() => document.querySelector('#error').textContent ||
      (!document.querySelector('#details').hidden && !document.querySelector('#run').disabled))
    assert.equal(await text('error'), '')
    assert.equal(await text('reading'), expected)
    console.log(await text('resultModel'), example, await text('times'), await text('hint'))
    assert.ok((await text('times')).startsWith(backend))
  }
  const accelerated = async () => {
    await page.waitForFunction(() => ['ready','failed','slower'].includes(document.querySelector('#engineState').dataset.phase))
    assert.match(await text('engineState'), /WebGPU ready/)
    console.log(await text('engineState'))
  }
  await page.goto(origin)
  await ready()
  assert.equal(await page.inputValue('#engine'), 'hybrid', 'Hardware WebGPU is required for this test')
  assert.equal(await text('size'), '33.16 MiB')
  assert.ok(!requests.some((p) => /^\/(ort|weights|gpu)\//.test(p)))
  await page.click('#full')
  assert.equal(await text('size'), '88.50 MiB')
  await page.click('#tiny')
  await scan('WASM')
  await accelerated()
  await scan('WebGPU')
  assert.ok(!requests.some((p) => p.includes('full.bin') || p.endsWith('.onnx')))
  await page.click('#full')
  await scan('WASM')
  await accelerated()
  await scan('WebGPU')
  await ctx.setOffline(true)
  await page.reload()
  await ready()
  assert.equal(await text('connection'), 'Ready offline')
  await scan('WASM')
  await accelerated()
  await scan('WebGPU', 'indoor', '020025')
  await page.click('#tiny')
  await accelerated()
  await scan('WebGPU', 'glare', '00001')
  await scan('WebGPU', 'breaker', '—')
  const worker = page.workers().find((w) => w.url().endsWith('/src/inference.worker.js'))
  assert.ok(worker)
  // Lose the actual device after a successful scan and retry a fresh frame offline.
  await worker.evaluate(async () => {
    const runtime = await import('/gpu/ort.webgpu.min.mjs')
    const device = await runtime.env.webgpu.device
    device.destroy()
    await device.lost
  })
  await scan('WASM', 'glare', '00001')
  assert.match(await text('engineState'), /WebGPU unavailable/)
  await page.selectOption('#engine', 'webgpu')
  await scan('WebGPU', 'indoor', '02002.5')
  await page.selectOption('#engine', 'wasm2')
  await scan('WASM · 2', 'indoor', '02002.5')
  await page.selectOption('#engine', 'wasm4')
  await scan('WASM · 4', 'glare', '00001')
  await page.click('#manage')
  await page.locator('#downloads .row').filter({hasText:'WebGPU files'}).getByRole('button').click()
  await page.waitForFunction(() => !document.querySelector('#downloads').textContent.includes('WebGPU files'))
  await page.keyboard.press('Escape')
  await page.reload()
  await ready()
  await scan('WASM')
  await ctx.setOffline(false)
  await page.waitForFunction(() => document.querySelector('#engine option[value=hybrid]')?.disabled === false)
  await page.selectOption('#engine', 'hybrid')
  assert.equal(await text('runText'), 'Add WebGPU')
  const release = Promise.withResolvers()
  await ctx.route('**/gpu/*', async route => {
    if (route.request().url().includes('?install=')) await release.promise
    await route.continue()
  })
  await page.click('#run')
  await page.waitForSelector('#engineState[data-phase=saving]')
  await page.click('#cancel')
  release.resolve()
  await page.waitForSelector('#transfer', { state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('#reading').textContent === '00037')
  assert.match(await text('engineState'), /canceled/)
  assert.match(await text('times'), /^WASM/)
  await ctx.setOffline(true)
  await page.reload()
  await ready()
  await scan('WASM', 'glare', '00001')
  assert.deepEqual(errors, [])
  console.log('Hybrid, hardware WebGPU, offline reuse, device loss, threads, GPU removal and cancellation passed.')
} finally {
  await browser.close()
}
