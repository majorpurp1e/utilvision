// Exercise touch interaction and reduced-resource policies with a real host GPU.
// Chrome's CPU throttle applies to the page. It is not a mobile SoC emulator.
import assert from 'node:assert/strict'
import { chromium, devices } from 'playwright-core'

const origin = new URL(process.env.BASE_URL || 'http://127.0.0.1:4175').origin
const browser = await chromium.launch({
  headless: true, channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
})
const errors = []
async function phone(memory, saveData = false, cores = 4) {
  const context = await browser.newContext({
    ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true
  })
  context.on('request', (r) => {
    if (r.url().startsWith('http') && (new URL(r.url()).origin !== origin || r.method() !== 'GET'))
      errors.push('Unexpected network request')
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(90000)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: cores })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.addInitScript(({ memory, saveData }) => {
    Object.defineProperty(navigator, 'deviceMemory', { value: memory })
    Object.defineProperty(navigator.connection, 'saveData', { value: saveData })
    // Record worker lifetimes without intercepting inference or adapter calls.
    window.engines = new Set()
    window.maxEngines = 0
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options)
        if (options?.name === 'uv-probe') return
        window.engines.add(this)
        window.maxEngines = Math.max(window.maxEngines, window.engines.size)
      }
      terminate() {
        window.engines.delete(this)
        super.terminate()
      }
    }
  }, { memory, saveData })
  await page.goto(origin)
  await ready(page)
  assert.deepEqual(await page.evaluate(() => [
    navigator.hardwareConcurrency, navigator.deviceMemory, navigator.connection.saveData,
    matchMedia('(pointer: coarse)').matches, isSecureContext, crossOriginIsolated
  ]), [cores, memory, saveData, true, true, true])
  return page
}
async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#runText')?.textContent !== 'Preparing…')
  assert.equal(await page.textContent('#error'), '')
}
async function scan(page, engine, input = 'round', expected = '00037', useRunButton = input === 'round') {
  const start = await page.evaluate(() => performance.now())
  if (input === 'camera') {
    const chooser = page.waitForEvent('filechooser')
    await page.tap('#take')
    const input = await chooser
    assert.equal(await input.element().getAttribute('capture'), 'environment')
    await input.setFiles('examples/glare.png')
  } else if (useRunButton) await page.tap('#run')
  else await page.tap('[data-key="' + input + '"]')
  await page.waitForFunction(() => document.querySelector('#error').textContent ||
    (!document.querySelector('#details').hidden && !document.querySelector('#run').disabled))
  const ms = await page.evaluate(t => Math.round(performance.now() - t), start)
  assert.equal(await page.textContent('#error'), '')
  assert.equal(await page.textContent('#reading'), expected)
  const times = await page.textContent('#times')
  assert.ok(times.startsWith(engine), times)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  console.log(await page.textContent('#resultModel'), input, times, 'tap to result', ms, 'ms')
}
async function accelerated(page) {
  await page.waitForFunction(() => ['ready', 'slower', 'failed'].includes(document.querySelector('#engineState').dataset.phase))
  const info = await page.textContent('#engineState')
  console.log(info)
  assert.match(info, /^WebGPU ready/)
}
try {
  for (const [memory, saver, cores] of [[2, false, 2], [8, true, 8]]) {
    const p = await phone(memory, saver, cores)
    assert.equal(await p.inputValue('#engine'), memory === 2 ? 'wasm1' : 'wasm4')
    assert.equal(await p.textContent('#size'), '10.97 MiB')
    assert.equal(await p.locator('#engine option[value=hybrid]').count(), memory === 2 ? 0 : 1)
    await p.context().close()
  }
  const p = await phone(4)
  assert.equal(await p.inputValue('#engine'), 'hybrid', 'Test requires a hardware WebGPU host')
  console.log(browser.version(), '390x844 touch · 4 logical cores · 4 GiB hint · 4x page CPU throttle')
  const slowLink = Promise.withResolvers()
  let held = false
  await p.context().route('**/gpu/*', async route => {
    if (route.request().url().includes('?install=') && !held) {
      held = true
      await slowLink.promise
    }
    await route.continue()
  })
  for (const model of ['tiny', 'full']) {
    if (model === 'full') {
      await p.context().setOffline(false)
      await p.tap('#full')
      await p.tap('[data-key=round]')
    }
    await scan(p, 'WASM · 2')
    if (model === 'tiny') {
      assert.equal(held, true)
      assert.equal(await p.getAttribute('#engineState', 'data-phase'), 'saving')
      console.log('The first CPU reading arrived while the WebGPU download was stalled.')
      slowLink.resolve()
    }
    await p.waitForSelector('#transfer', { state: 'hidden' })
    await p.context().setOffline(true)
    await p.reload()
    await ready(p)
    assert.equal(await p.textContent('#connection'), 'Ready offline')
    // This is the cold, local-file scan, excluding installation and photo selection.
    await scan(p, 'WASM · 2')
    await p.waitForSelector('#engineState[data-phase=warming]')
    if (model === 'tiny') {
      // Interrupt a warmup without losing the user's photo or posting a stale result.
      await scan(p, 'WASM · 2', 'camera', '00001')
    }
    await accelerated(p)
    assert.equal(await p.textContent('#reading'), model === 'tiny' ? '00001' : '00037')
    for (const sample of ['round', 'glare', 'indoor'])
      await scan(p, 'WebGPU', sample, sample === 'round' ? '00037' : sample === 'glare' ? '00001'
        : model === 'tiny' ? '02002.5' : '020025', false)
    assert.equal(await p.evaluate(() => window.maxEngines), 1, 'Only one runtime should be live')
    if (model === 'tiny') {
      await p.tap('#live')
      await p.waitForFunction(() => document.querySelector('#hint').textContent.includes('Scanning live'))
      assert.match(await p.textContent('#times'), /^WebGPU/)
      await p.tap('#stop')
      assert.equal(await p.evaluate(() => document.querySelector('#video').srcObject), null)
    }
    // Compare with the explicit WebGPU path on the same photo in a new
    // worker. This includes the two verification passes and the user's scan.
    await scan(p, 'WebGPU', 'round', '00037', false)
    await p.selectOption('#engine', 'webgpu')
    console.log('Explicit WebGPU with a fresh worker')
    await scan(p, 'WebGPU')
    await p.selectOption('#engine', 'hybrid')
  }
  assert.deepEqual(errors, [])
  console.log('Touch capture, live camera, offline restart, constrained memory, saver and both readers passed.')
} finally {
  await browser.close()
}
