import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.BASE_URL || 'http://127.0.0.1:4175').origin
const profileRoot = resolve(tmpdir(), 'uv-test-')
const failures = [],
  requests = []
const results = { tiny: ['00037', '00001', '02002.5', '—'], full: ['00037', '00001', '020025', '—'] }
const profile = await mkdtemp(profileRoot)
let ctx, page
async function open(offline = false) {
  ctx = await chromium.launchPersistentContext(profile, {
    channel: process.env.CHROME_CHANNEL || 'chrome',
    headless: true,
    offline,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    viewport: { width: 1366, height: 920 }
  })
  console.log('Chrome', ctx.browser()?.version(), offline ? 'offline' : 'online')
  ctx.setDefaultTimeout(60000)
  ctx.on('request', (r) => {
    const u = new URL(r.url())
    if (!['http:', 'https:'].includes(u.protocol)) return
    if (u.origin !== origin || r.method() !== 'GET' || r.postData() !== null)
      failures.push('Unexpected request to ' + u.origin + u.pathname)
    requests.push(u.pathname)
  })
  page = ctx.pages()[0] || (await ctx.newPage())
  // Exercise the CPU-only path even on GPU-equipped development hosts.
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 220))
  })
  await page.goto(origin + '/')
  await ready()
  assert.equal(await page.evaluate(() => navigator.onLine), !offline)
}
const text = async (s) => page.locator(s).textContent()
const click = async (s) => page.locator(s).click()
async function ready() {
  await page.waitForFunction(
    () =>
      document.querySelector('#error')?.hidden === false ||
      document.querySelector('#runText')?.textContent !== 'Preparing…'
  )
  assert.equal(await text('#error'), '')
}
async function result(expected) {
  await page.waitForFunction(
    () =>
      !document.querySelector('#error').hidden ||
      (!document.querySelector('#details').hidden && !document.querySelector('#run').disabled)
  )
  assert.equal(await text('#error'), '')
  if (expected) assert.equal(await text('#reading'), expected)
}
async function run(expected) {
  await page.waitForFunction(() => !document.querySelector('#run').disabled)
  const start = await page.evaluate(() => {
    const t = performance.now()
    document.querySelector('#run').click()
    return t
  })
  await result(expected)
  return Math.round(await page.evaluate((t) => performance.now() - t, start))
}
async function examples(model) {
  for (const [i, key] of ['round', 'glare', 'indoor', 'breaker'].entries()) {
    await click('[data-key="' + key + '"]')
    await result(results[model][i])
    assert.equal(await page.locator('#compare').isVisible(), true)
    assert.equal(await page.locator('#copy').isDisabled(), key === 'breaker')
    if (key === 'indoor' && model === 'tiny') assert.equal(await text('#resultTitle'), 'Check reading')
    if (key === 'breaker') assert.equal(await text('#resultTitle'), 'No display found')
  }
  console.log(model, 'all four references checked')
}
async function viewport() {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'Overflow at ' + width + 'px on ' + page.url()
    )
  }
}
async function verifyOffline(model) {
  assert.equal(await text('#connection'), 'Ready offline')
  assert.equal(await page.locator('#' + model).getAttribute('aria-pressed'), 'true')
  const cold = await run('00037')
  const warm = []
  for (let n = 0; n < 5; n++) warm.push(await run('00037'))
  console.log(model, JSON.stringify({ cold, warm, median: [...warm].sort((a, b) => a - b)[2] }))
  await examples(model)
  await page.setInputFiles('#picker', resolve('examples/glare.png'))
  await result('00001')
  assert.equal(await page.locator('#compare').isVisible(), false)
  await viewport()
  await click('#take')
  await page.waitForFunction(() => document.querySelector('#video').videoWidth > 0)
  await page.evaluate(
    () => (window.lastTrack = document.querySelector('#video').srcObject.getVideoTracks()[0])
  )
  await click('#snap')
  await result()
  assert.equal(await page.evaluate(() => lastTrack.readyState), 'ended')
  assert.equal(await page.locator('#compare').isVisible(), false)
  await click('#live')
  await page.waitForFunction(() => document.querySelector('#hint').textContent.includes('Scanning live'))
  assert.equal(await page.locator('#compare').isVisible(), false)
  await click('#flip')
  await page.waitForFunction(() => !document.querySelector('#liveControls').hidden)
  await click('#stop')
  assert.equal(await page.evaluate(() => document.querySelector('#video').srcObject), null)
  await page.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      }
    })
  )
  await click('#take')
  await page.waitForFunction(() =>
    document.querySelector('#error').textContent.includes('Camera unavailable')
  )
  await click('#zoom')
  await page.keyboard.press('Escape')
  await page.goto(origin + '/about.html')
  await page.locator('#readers .plotRow').first().waitFor()
  assert.equal(await text('#readers .plotRow:first-child span'), 'Tiny')
  assert.deepEqual(await page.locator('#sizes strong').allTextContents(), ['13.04 MB', '9.29 MB'])
  assert.deepEqual(await page.locator('#installs strong').allTextContents(), ['19.62 MiB', '10.97 MiB'])
  assert.match(await page.locator('#hub').getAttribute('href'), /\/tree\/[a-f0-9]{40}\/v2\.1$/)
  await page.locator('#steps button').last().press('Enter')
  assert.equal(await text('#stepHeading'), 'Read every digit')
  await viewport()
  await page.goto(origin + '/')
  await ready()
  console.log(model, 'offline file, camera, denial, keyboard, viewports and architecture OK')
}
async function remove(index) {
  await click('#manage')
  const button = page.locator('#downloads button').nth(index)
  assert.equal(await button.innerText(), 'Remove')
  await button.click()
  await page.waitForFunction(
    (i) => document.querySelectorAll('#downloads button')[i]?.textContent === 'Select',
    index
  )
  await page.keyboard.press('Escape')
}
async function verify() {
  await open()
  assert.equal(await text('#runText'), 'Download Tiny')
  assert.equal(await page.locator('#engine option[value=webgpu]').count(), 0)
  assert.equal(await text('#size'), '10.97 MiB')
  await click('#full')
  assert.equal(await text('#size'), '65.83 MiB')
  await click('#tiny')
  assert.equal(await page.locator('#newVersion').isVisible(), false)
  await click('#manage')
  await click('#storage a[href="/update.html"]')
  await page.waitForURL(origin + '/#models')
  await ready()
  assert.equal(await text('#runText'), 'Download Tiny')
  assert.equal(await page.locator('#newVersion').isVisible(), false)
  await page.evaluate(async () => {
    await caches.open('utilvision-models-v2')
  })
  await click('#manage')
  await page.locator('#downloads .row').filter({hasText:'Earlier version'}).getByRole('button').click()
  await page.waitForFunction(async () => !(await caches.has('utilvision-models-v2')))
  await page.keyboard.press('Escape')
  assert(!requests.some((s) => s.startsWith('/weights/')))
  await page.evaluate(() => {
    document.querySelector('#run').click()
    document.querySelector('#cancel').click()
  })
  await page.waitForFunction(
    () =>
      document.querySelector('#hint').textContent.includes('canceled') &&
      !document.querySelector('#run').disabled
  )
  await page.evaluate(() => {
    window.estimate = navigator.storage.estimate.bind(navigator.storage)
    navigator.storage.estimate = async () => ({ quota: 1, usage: 1 })
  })
  await click('#run')
  await page.waitForFunction(() => document.querySelector('#error').textContent.includes('Storage is full'))
  await page.evaluate(() => (navigator.storage.estimate = window.estimate))
  await run('00037')
  assert(!requests.includes('/weights/full.ort'))
  assert(!requests.some((path) => path.endsWith('.onnx') || path.startsWith('/ort/ort-wasm-')))
  await ctx.close()
  await open(true)
  await verifyOffline('tiny')
  await click('#full')
  assert.equal(await text('#runText'), 'Connect to download')
  assert.equal(await text('#size'), '59.30 MiB')
  await ctx.setOffline(false)
  await page.waitForFunction(() => !document.querySelector('#run').disabled)
  await run('00037')
  await ctx.close()
  await open(true)
  await click('#tiny')
  await run('00037')
  await click('#full')
  await run('00037')
  await remove(0)
  assert.equal(await text('#connection'), 'Ready offline')
  await ctx.close()
  await open(true)
  await verifyOffline('full')
  await page.evaluate(async () => {
    const c = await caches.open('uv-verified-v2')
    const { files } = await (await fetch('/release.json')).json()
    await c.put('/.asset/' + files['/weights/display.uvp'].sha, new Response('corrupt'))
  })
  await page.reload()
  await ready()
  assert.equal(await text('#runText'), 'Connect to download')
  await ctx.setOffline(false)
  await page.waitForFunction(() => document.querySelector('#runText').textContent === 'Repair Full')
  await run('00037')
  await remove(1)
  assert.equal(
    await page.evaluate(async () => (await (await caches.open('uv-verified-v2')).keys()).length),
    0
  )
  await page.reload()
  await ready()
  await click('#full')
  await run('00037')
  await ctx.setOffline(true)
  await page.reload()
  await ready()
  await run('00037')
  assert(!requests.some((path) => path.startsWith('/gpu/')))
  assert.deepEqual(failures, [])
  console.log(
    'Passed restart, both profiles, cancellation, quota, removal, repair and Full-only setup. All requests were same-origin GETs.'
  )
}
try {
  await verify()
} catch (error) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 900))
  throw error
} finally {
  await ctx?.close()
  if (resolve(profile).startsWith(profileRoot) && profile.length === profileRoot.length + 6)
    await rm(profile, { force: true, recursive: true, maxRetries: 6, retryDelay: 500 })
}
