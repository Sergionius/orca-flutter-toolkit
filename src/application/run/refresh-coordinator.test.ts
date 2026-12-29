import assert from 'node:assert/strict'
import test from 'node:test'
import { createRefreshCoordinator } from './refresh-coordinator.ts'

function run() {
  let resolve!: (value: string) => void
  const calls: Array<{ restart: boolean; reason?: string }> = []
  const result = {
    root: '/project', mode: 'debug', state: 'running', progress: '', error: '', logs: [], history: { id: 'run-1' },
    title: 'Run', deviceId: 'phone', device: 'Phone', appId: 'app', started: true, supportsRestart: true, done: false, links: {},
    closed: new Promise<void>(() => {}), stop: async () => {}, signal: () => {},
    restart: (fullRestart: boolean, reason?: string) => {
      calls.push({ restart: fullRestart, reason })
      return new Promise<string>((ok) => { resolve = ok })
    }
  }
  return { result: result as any, calls, finish: (message = 'Hot reload complete') => resolve(message) }
}

test('source positions are invalidated only after a confirmed refresh, never a skipped one', async () => {
  const fixture = run()
  let count = 0
  const coordinator = createRefreshCoordinator(fixture.result, () => { count++ })
  await coordinator.request({ mode: 'reload', source: 'agent', automatic: true, automation: 'off' })
  for (const mode of ['reload', 'restart'] as const) {
    const before = count
    const pending = coordinator.request({ mode, source: 'panel' })
    assert.equal(count, before)
    fixture.finish()
    await pending
    assert.equal(count, before + 1)
  }
  assert.equal(count, 2)
})

test('confirmed CLI package snapshot suppresses queued duplicate, not a later revert or stronger request', async () => {
  const fixture = run()
  fixture.result.captureRefreshVersion = async () => 'whole-package-A'
  const coordinator = createRefreshCoordinator(fixture.result)
  const automatic = (version: string, mode: 'reload' | 'restart' = 'reload') => coordinator.request({ version, mode, source: 'agent', automatic: true })
  const manual = coordinator.request({ version: 'one-file', mode: 'reload', source: 'cli' })
  const pending = automatic('whole-package-A')
  await new Promise(resolve => setImmediate(resolve))
  fixture.finish()
  await manual
  assert.equal((await pending).reason, 'already_applied')
  for (const version of ['whole-package-A', 'B', 'whole-package-A']) {
    const result = automatic(version, 'restart')
    fixture.finish()
    assert.equal((await result).mode, 'restart')
  }
  assert.equal(fixture.calls.length, 4)
})

test('coordinator serializes refreshes and merges a pending reload into restart', async () => {
  const fixture = run()
  const coordinator = createRefreshCoordinator(fixture.result)
  const first = coordinator.request({ mode: 'reload', source: 'save' })
  const second = coordinator.request({ mode: 'reload', source: 'agent' })
  const third = coordinator.request({ mode: 'restart', source: 'panel' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(fixture.calls, [{ restart: false, reason: 'save' }])
  fixture.finish()
  assert.equal((await first).mode, 'reload')
  await new Promise((resolve) => setImmediate(resolve))
  fixture.finish()
  assert.equal((await second).mode, 'restart')
  assert.equal((await third).mode, 'restart')
  assert.deepEqual(fixture.calls, [{ restart: false, reason: 'save' }, { restart: true, reason: undefined }])
})

test('reload-only automation never becomes an automatic restart', async () => {
  const fixture = run()
  const coordinator = createRefreshCoordinator(fixture.result)
  const result = await coordinator.request({ mode: 'restart', source: 'agent', automatic: true, automation: 'reload' })
  assert.deepEqual(result, { skipped: true, reason: 'manual_action_required', message: 'These changes require a manual Hot Restart.' })
  assert.equal(fixture.calls.length, 0)
})

test('a newer file version after a CLI refresh is not treated as applied', async () => {
  const fixture = run()
  const coordinator = createRefreshCoordinator(fixture.result)
  const cli = coordinator.request({ mode: 'reload', source: 'cli', version: 'path:old' })
  await new Promise((resolve) => setImmediate(resolve)); fixture.finish(); await cli
  const newer = coordinator.request({ mode: 'reload', source: 'agent', automatic: true, automation: 'smart', version: 'path:new' })
  await new Promise((resolve) => setImmediate(resolve)); fixture.finish(); await newer
  assert.equal(fixture.calls.length, 2)
  assert.equal(newer.reason, undefined)
})

test('successful versions are deduplicated but manual requests remain intentional', async () => {
  const fixture = run()
  const coordinator = createRefreshCoordinator(fixture.result)
  const first = coordinator.request({ mode: 'reload', source: 'agent', automatic: true, automation: 'smart', version: 'v1' })
  await new Promise((resolve) => setImmediate(resolve)); fixture.finish(); await first
  const duplicate = await coordinator.request({ mode: 'reload', source: 'agent', automatic: true, automation: 'smart', version: 'v1' })
  assert.equal(duplicate.reason, 'already_applied')
  const manual = coordinator.request({ mode: 'reload', source: 'panel', version: 'v1' })
  await new Promise((resolve) => setImmediate(resolve)); fixture.finish(); await manual
  assert.equal(fixture.calls.length, 2)
})
