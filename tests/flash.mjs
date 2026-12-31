import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.BASE_URL || 'http://127.0.0.1:4175').origin
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
try {
  const ctx = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  const errors = [], fetched = new Set()
  page.setDefaultTimeout(90000)
  page.on('pageerror', error => errors.push(error.message))
  ctx.on('request', r => {
    const url = new URL(r.url())
    if (!url.protocol.startsWith('http')) return
    if (url.origin !== origin || r.method() !== 'GET') errors.push('Unexpected request to ' + url.origin)
    if (/^\/(gpu|ort|weights)\//.test(url.pathname)) fetched.add(url.pathname)
  })
  const text = id => page.textContent('#' + id)
  const ready = async () => {
    await page.waitForFunction(() => document.querySelector('#runText')?.textContent !== 'Preparing…')
    assert.equal(await text('error'), '')
  }
  async function scan(key, expected) {
    await page.tap(key ? '[data-key="' + key + '"]' : '#run')
    await page.waitForFunction(() => !document.querySelector('#error').hidden ||
      (!document.querySelector('#details').hidden && !document.querySelector('#run').disabled))
    assert.equal(await text('error'), '')
    assert.equal(await text('reading'), expected)
    assert.match(await text('times'), /^WASM/)
    console.log(await text('resultModel'), key || 'round', await text('times'))
  }
  async function drop(label) {
    await page.tap('#manage')
    const button = page.locator('#downloads .row').filter({hasText: label}).getByRole('button')
    await button.tap()
    await page.locator('#downloads .row').filter({hasText: label}).getByRole('button', {name:'Select'}).waitFor()
    await page.locator('#storage [data-close]').tap()
  }
  await page.goto(origin + '/')
  await ready()
  assert.equal(await page.getAttribute('#tiny', 'aria-pressed'), 'true')
  const initial = await page.inputValue('#engine')
  await page.tap('#flash')
  assert.equal(await text('size'), '6.68 MiB')
  assert.equal(await text('runText'), 'Download Flash')
  assert.equal(await page.locator('#engine option[value=webgpu], #engine option[value=hybrid]').count(), 0)
  await page.tap('#tiny')
  assert.equal(await page.inputValue('#engine'), initial)
  await page.goto(origin + '/?model=flash#models')
  await ready()
  assert.equal(await page.getAttribute('#flash', 'aria-pressed'), 'true')
  await scan(null, '00037')
  assert.ok(fetched.has('/weights/flash-display.uvq') && fetched.has('/weights/flash.uvq'))
  assert.ok([...fetched].every(url => url.startsWith('/ort/') || url.endsWith('.uvq')))
  await ctx.setOffline(true)
  await page.goto(origin + '/')
  await ready()
  assert.equal(await text('connection'), 'Ready offline')
  assert.equal(await page.getAttribute('#flash', 'aria-pressed'), 'true')
  for (const [key, val] of [['round','00037'],['indoor','02002.5'],['glare','00001'],['breaker','—']])
    await scan(key, val)
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('#models button')].every(b => b.scrollWidth <= b.clientWidth)), true)
  }
  await page.goto(origin + '/about.html#flash')
  await page.locator('#flashSizes .plotRow').first().waitFor()
  assert.deepEqual(await page.locator('#flashSizes strong').allTextContents(), ['10.97 MiB','6.68 MiB'])
  await page.goto(origin + '/')
  await ready()
  await ctx.setOffline(false)
  await page.tap('#tiny')
  await page.selectOption('#engine', 'wasm2')
  await scan(null, '00037')
  await drop('Tiny')
  await ctx.setOffline(true)
  await page.reload()
  await ready()
  await scan('round', '00037')
  await drop('Flash')
  assert.equal(await page.evaluate(async () => (await (await caches.open('uv-verified-v2')).keys()).length), 0)
  assert.deepEqual(errors, [])
  console.log('Flash download isolation, offline, direct link, shared runtime cleanup and touch layouts passed.')
} finally {
  await browser.close()
}
