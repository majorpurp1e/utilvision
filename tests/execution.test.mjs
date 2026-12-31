import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { hardwareAdapter, devicePolicy, fasterGPU, cpuThreads } from '../src/acceleration.js'
import { createSession } from '../src/execution.js'

test('probe retries compatibility mode and rejects software adapters', async () => {
  const adapter = { info: { isFallbackAdapter: false } }
  assert.equal((await hardwareAdapter({ requestAdapter: () => adapter })).level, 'core')
  for (const unavailable of [null, { isFallbackAdapter: true }, { info: { isFallbackAdapter: true } }]) {
    const gpu = { requestAdapter: ({featureLevel}) => featureLevel ? adapter : unavailable }
    assert.equal((await hardwareAdapter(gpu)).level, 'compatibility')
    assert.equal(await hardwareAdapter({ requestAdapter: () => unavailable }), null)
  }
  assert.equal(await hardwareAdapter({ requestAdapter() { throw Error('blocked') } }), null)
})

test('mobile policies and speed margin avoid unreliable automatic choices', () => {
  assert.equal(devicePolicy(2, true, 'tiny').hybrid, false)
  assert.equal(devicePolicy(4, true, 'tiny').serial, true)
  assert.equal(devicePolicy(undefined, true, 'full').serial, true)
  assert.equal(devicePolicy(8, true, 'full').serial, true)
  assert.equal(devicePolicy(8, true, 'tiny').serial, false)
  assert.equal(cpuThreads('wasm1', true, 16), 1)
  assert.equal(fasterGPU(300, 262), true)
  for (const ms of [0, -1, 270, 290, 400, NaN]) assert.equal(fasterGPU(300, ms), false)
})

function rig(t, { serial = false, mode = 'hybrid', time = 50, wrong, stall, started } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const old = globalThis.document
  globalThis.document = { hidden: false }
  t.after(() => { globalThis.document = old })
  const events = [], frames = [], open = new Set()
  const session = createSession({
    model: 'tiny', cpu: 'wasm2', mode, serial, build: 'test',
    changed: ({phase}) => events.push(phase),
    fixture: async () => ({ reference: true }),
    spawn(model, engine) {
      const gpu = engine === 'webgpu'
      assert.ok(!serial || !open.size, 'Single-engine mode overlapped workers')
      open.add(engine)
      return {
        async scan(frame) {
          if (frame.reference) {
            if (gpu && stall) await stall.promise
            return { reading: gpu && wrong ? '99999' : '00037', totalMs: gpu ? time : 400 }
          }
          frames.push([frame, engine])
          if (gpu && frame.lose) throw Error('lost')
          if (!gpu && started) await started.promise
          return { engine }
        },
        close() { open.delete(engine) }
      }
    }
  })
  t.after(() => session.close())
  async function warm(live = false) {
    session.schedule(live)
    t.mock.timers.tick(900)
    await flush()
  }
  return { session, events, frames, open, warm }
}

test('GPU promotion waits for a verified example and preserves an in-flight CPU scan', async t => {
  const stall = Promise.withResolvers(), started = Promise.withResolvers()
  const { session, open, warm } = rig(t, { stall, started })
  await warm()
  assert.equal(session.phase, 'warming')
  const photo = session.scan({})
  stall.resolve()
  await flush()
  assert.equal(session.phase, 'ready')
  assert.equal(open.size, 2)
  started.resolve()
  assert.equal((await photo).engine, 'wasm2')
  assert.deepEqual([...open], ['webgpu'])
  assert.equal((await session.scan({})).engine, 'webgpu')
})

test('slow or incorrect GPU remains off for later photos', async t => {
  for (const args of [{ wrong: true }, { time: 383 }]) {
    await t.test(JSON.stringify(args), async child => {
      const { session, open, warm } = rig(child, args)
      await warm()
      assert.equal(session.phase, args.wrong ? 'failed' : 'slower')
      assert.equal((await session.scan({})).engine, 'wasm2')
      await warm()
      assert.deepEqual([...open], ['wasm2'])
    })
  }
})

test('a GPU failure retries the original image once and stays on WASM', async t => {
  const { session, frames, warm } = rig(t)
  await warm()
  const frame = { lose: true }
  assert.equal((await session.scan(frame)).engine, 'wasm2')
  assert.deepEqual(frames.map(([, engine]) => engine), ['webgpu', 'wasm2'])
  assert.ok(frames.every(([image]) => image === frame))
  assert.equal(session.phase, 'failed')
  await warm()
  assert.equal((await session.scan({})).engine, 'wasm2')
})

test('low-memory phones cancel warmup for a photo and ignore stale GPU completion', async t => {
  const stall = Promise.withResolvers()
  const { session, open, warm } = rig(t, { serial: true, stall })
  await warm()
  assert.equal(session.phase, 'warming')
  assert.equal((await session.scan({})).engine, 'wasm2')
  stall.resolve()
  await warm(true)
  assert.equal(session.phase, 'idle')
  assert.deepEqual([...open], ['wasm2'])
  await warm()
  assert.equal(session.phase, 'ready')
  assert.deepEqual([...open], ['webgpu'])
})

test('suspending or replacing the model cancels background work', async t => {
  const stall = Promise.withResolvers()
  const { session, events, open, warm } = rig(t, { stall })
  await warm()
  session.suspend()
  document.hidden = true
  await warm()
  assert.equal(session.phase, 'idle')
  document.hidden = false
  await warm()
  session.close()
  stall.resolve()
  await flush()
  assert.equal(open.size, 0)
  assert.ok(!events.includes('ready'))
})
