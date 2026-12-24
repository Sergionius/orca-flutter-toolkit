import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentActivity } from './activity.ts'
import { createAgentAutoRefresh } from './auto-refresh.ts'
import type { AgentChangeTracker, AgentFileSnapshot } from './ports.ts'

const file = (hash: string): AgentFileSnapshot => new Map([['lib/main.dart', { size: hash.length, mtimeMs: 1, hash }]])
const files = (spec: Record<string, string>): AgentFileSnapshot => new Map(Object.entries(spec).map(([path, hash]) => [path, { size: hash.length, mtimeMs: 1, hash }]))

function makeFixture(starting = false) {
  const activity = createAgentActivity()
  let current = file('before')
  const calls: unknown[] = []
  const tracker: AgentChangeTracker = {
    snapshot: async () => current,
    inspect: async () => ({ snapshot: current, reliable: true, diagnostics: [] }),
    watch: () => () => {}
  }
  const closed = new Promise<void>(() => {})
  const run = {
    root: '/project', workspaceId: 'workspace-a', mode: 'debug', state: 'running', progress: '', error: '', logs: [],
    history: { id: 'run-a' }, title: 'Run', deviceId: 'phone', device: 'Phone', appId: 'app', started: true,
    supportsRestart: true, done: false, links: {}, closed, stop: async () => {}, restart: async () => 'ok', signal: () => {}
  } as any
  if (starting) { run.started = false; run.supportsRestart = false; run.state = 'starting' }
  let refreshResult: any = null
  const auto = createAgentAutoRefresh({
    activity,
    tracker: () => tracker,
    setting: async () => 'smart',
    stabilizationMs: 1,
    refresh: async (input) => { calls.push(input); if (refreshResult) throw refreshResult; return { message: input.mode === 'restart' ? 'Hot restart complete' : 'Hot reload complete', mode: input.mode } }
  })
  auto.attach(run)
  return { activity, auto, run, calls, set(value: AgentFileSnapshot) { current = value }, fail(error: Error | null) { refreshResult = error } }
}

let eventClock = 0
const event = (state: 'working' | 'blocked' | 'waiting' | 'done', outcome: 'success' | 'cancelled' | 'error' | 'unknown' | null = null, agentId = 'agent-1') => ({
  workspaceId: 'workspace-a', agentId, paneKey: agentId, terminalId: agentId, sessionId: agentId, state, status: state === 'done' ? outcome ?? 'unknown' : state, outcome,
  receivedAt: ++eventClock, stateStartedAt: eventClock
} as const)

test('refreshes once after successful agent completion and ignores pre-existing changes', async () => {
  const fixture = makeFixture()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.set(file('after'))
  fixture.activity.accept(event('working'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 0)
  fixture.set(file('final'))
  fixture.activity.accept(event('working'))
  await new Promise((resolve) => setImmediate(resolve))
  fixture.set(file('changed'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 1)
  fixture.auto.dispose()
})

test('waits for multiple agents and does not refresh on cancellation or waiting', async () => {
  const fixture = makeFixture()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.activity.accept(event('working', null, 'agent-1'))
  fixture.activity.accept(event('working', null, 'agent-2'))
  fixture.set(file('changed'))
  fixture.activity.accept(event('done', 'success', 'agent-1'))
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(fixture.calls.length, 0)
  fixture.activity.accept(event('waiting', null, 'agent-2'))
  fixture.activity.accept(event('done', 'success', 'agent-2'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 1)
  fixture.auto.dispose()
})

test('agent event, file diff and completion produce one confirmed coordinator refresh', async () => {
  const fixture = makeFixture()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.activity.accept(event('working'))
  await new Promise((resolve) => setImmediate(resolve))
  fixture.set(file('changed'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 1)
  assert.equal((fixture.calls[0] as any).source, 'agent')
  assert.equal((fixture.calls[0] as any).mode, 'restart')
  fixture.auto.dispose()
})

test('stopping a run disposes observation and prevents a late refresh', async () => {
  const fixture = makeFixture()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.run.done = true
  fixture.run.closed = Promise.resolve()
  await fixture.run.closed
  fixture.activity.accept(event('working'))
  fixture.set(file('changed'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 0)
  fixture.auto.dispose()
})

test('a failed refresh can be followed by a corrected agent change', async () => {
  const fixture = makeFixture()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.fail(new Error('compile error'))
  fixture.activity.accept(event('working'))
  await new Promise((resolve) => setImmediate(resolve))
  fixture.set(file('broken'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 1)
  fixture.fail(null)
  fixture.activity.accept(event('working'))
  await new Promise((resolve) => setImmediate(resolve))
  fixture.set(file('fixed'))
  fixture.activity.accept(event('done', 'success'))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(fixture.calls.length, 2)
  fixture.auto.dispose()
})

test('onLaunch before app.start, waiting and resume preserve one baseline', async () => {
  const f = makeFixture(true)
  const state = () => f.auto.state('workspace-a', null)
  assert.equal((await state()).refreshAvailable, false)
  Object.assign(f.run, { state: 'running', started: true, supportsRestart: true })
  assert.equal((await state()).refreshAvailable, true)
  f.activity.accept(event('working'))
  f.set(file('changed'))
  f.activity.accept(event('waiting'))
  f.activity.accept(event('working'))
  f.activity.accept(event('done', 'success'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  assert.equal((await state()).refreshExpected, false)
  f.activity.accept(event('working'))
  f.activity.accept(event('done', 'success'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await state()).status, 'idle')
  f.auto.dispose()
})

test('plain terminal and unconfirmed completions refresh automatically; explicit cancellation and failure never refresh', async () => {
  const f = makeFixture()
  const ui = (hash: string) => new Map([['lib/ui.dart', { hash, size: 1, mtimeMs: 1 }]])
  await new Promise(resolve => setImmediate(resolve))
  f.set(ui('old'))
  let calls = 0
  for (const outcome of [null, 'unknown'] as const) {
    f.activity.accept(event('working'))
    f.set(ui(String(outcome)))
    f.activity.accept(event('done', outcome))
    await new Promise(resolve => setTimeout(resolve, 10))
    calls++
    assert.equal(f.calls.length, calls)
    assert.equal((f.calls[calls - 1] as any).mode, 'reload')
  }
  for (const outcome of ['cancelled', 'error'] as const) {
    f.activity.accept(event('working'))
    f.set(ui(String(outcome)))
    f.activity.accept(event('done', outcome))
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(f.calls.length, calls)
    assert.equal((await f.auto.state('workspace-a', null)).reasonCode, 'agent_failed')
  }
  f.auto.dispose()
})

test('restart is applied automatically after success, missing outcome and unconfirmed completion', async () => {
  const f = makeFixture()
  const state = () => f.auto.state('workspace-a', null)
  await new Promise(resolve => setImmediate(resolve))
  let calls = 0
  for (const outcome of ['success', null, 'unknown'] as const) {
    f.activity.accept(event('working'))
    await new Promise(resolve => setImmediate(resolve))
    f.set(file(`restart-${outcome ?? 'plain'}`))
    f.activity.accept(event('done', outcome))
    await new Promise(resolve => setTimeout(resolve, 10))
    calls++
    assert.equal(f.calls.length, calls)
    const request = f.calls[calls - 1] as any
    assert.equal(request.mode, 'restart')
    assert.equal(request.source, 'agent')
    assert.equal(request.automatic, true)
    assert.equal(request.automation, 'smart')
    const current = await state()
    assert.equal(current.status, 'restart complete')
    assert.equal(current.lastOperation, 'restart')
    assert.equal(current.lastMessage, 'Hot restart complete')
    assert.notEqual(current.reasonCode, 'manual_restart_required')
  }
  f.auto.dispose()
})

test('reload is applied automatically after success, missing outcome and unconfirmed completion', async () => {
  const f = makeFixture()
  const ui = (hash: string) => new Map([['lib/ui.dart', { hash, size: 1, mtimeMs: 1 }]])
  const state = () => f.auto.state('workspace-a', null)
  await new Promise(resolve => setImmediate(resolve))
  f.set(ui('initial'))
  let calls = 0
  for (const outcome of ['success', null, 'unknown'] as const) {
    f.activity.accept(event('working'))
    await new Promise(resolve => setImmediate(resolve))
    f.set(ui(`reload-${outcome ?? 'plain'}`))
    f.activity.accept(event('done', outcome))
    await new Promise(resolve => setTimeout(resolve, 10))
    calls++
    assert.equal(f.calls.length, calls)
    assert.equal((f.calls[calls - 1] as any).mode, 'reload')
    const current = await state()
    assert.equal(current.status, 'reload complete')
    assert.equal(current.lastOperation, 'reload')
    assert.equal(current.lastMessage, 'Hot reload complete')
    assert.notEqual(current.reasonCode, 'manual_restart_required')
  }
  f.auto.dispose()
})

test('off cancels observation and reload only requires manual restart', async () => {
  const f = makeFixture()
  f.auto.setMode('off')
  f.set(file('off-change'))
  f.activity.accept(event('working'))
  f.activity.accept(event('done', 'success'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 0)
  assert.equal((await f.auto.state('workspace-a', null)).status, 'disabled')
  assert.equal(f.run.captureRefreshVersion(), undefined)
  f.auto.setMode('reload')
  f.activity.accept(event('working'))
  f.set(file('unconfirmed'))
  f.activity.accept(event('done', 'unknown'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await f.auto.state('workspace-a', null)).reasonCode, 'agent_failed')
  assert.equal(f.calls.length, 0)
  f.activity.accept(event('working'))
  f.set(file('plain-main'))
  f.activity.accept(event('done', null))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await f.auto.state('workspace-a', null)).reasonCode, 'manual_restart_required')
  assert.equal(f.calls.length, 0)
  f.activity.accept(event('working'))
  f.set(file('new-main'))
  f.activity.accept(event('done', 'success'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await f.auto.state('workspace-a', null)).reasonCode, 'manual_restart_required')
  assert.equal(f.calls.length, 0)
  f.auto.dispose()
})

test('native changes keep native_rebuild_required for plain and unconfirmed completions', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  const state = () => f.auto.state('workspace-a', null)
  f.set(files({ 'lib/main.dart': 'base', 'android/app/build.gradle': 'base' }))
  for (const outcome of [null, 'unknown'] as const) {
    f.activity.accept(event('working'))
    f.set(files({ 'lib/main.dart': 'base', 'android/app/build.gradle': String(outcome) }))
    f.activity.accept(event('done', outcome))
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(f.calls.length, 0)
    assert.equal((await state()).status, 'manual action required')
    assert.equal((await state()).reasonCode, 'native_rebuild_required')
  }
  f.auto.dispose()
})

test('a failed automatic restart reports refresh_failed without retries and allows the next cycle', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  const state = () => f.auto.state('workspace-a', null)
  f.fail(new Error('compile error'))
  f.activity.accept(event('working'))
  f.set(file('broken'))
  f.activity.accept(event('done', null))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  assert.equal((await state()).status, 'error')
  assert.equal((await state()).reasonCode, 'refresh_failed')
  assert.equal((await state()).reason, 'compile error')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(f.calls.length, 1)
  f.fail(null)
  f.activity.accept(event('working'))
  f.set(file('fixed'))
  f.activity.accept(event('done', null))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 2)
  assert.equal((await state()).status, 'restart complete')
  f.auto.dispose()
})

test('mixed UI and restart-category changes submit exactly one automatic restart after plain terminal completion', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  f.set(files({ 'lib/main.dart': 'base-main', 'lib/ui.dart': 'base-ui' }))
  f.activity.accept(event('working'))
  f.set(files({ 'lib/main.dart': 'new-main', 'lib/ui.dart': 'new-ui' }))
  f.activity.accept(event('done', null))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  const request = f.calls[0] as any
  assert.equal(request.mode, 'restart')
  assert.equal(request.automation, 'smart')
  assert.equal(request.automatic, true)
  assert.equal(request.source, 'agent')
  assert.equal((await f.auto.state('workspace-a', null)).status, 'restart complete')
  f.auto.dispose()
})

test('multiple agents with plain and unconfirmed completions refresh once after the last participant', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  f.set(files({ 'lib/main.dart': 'base-main', 'lib/ui.dart': 'base-ui' }))
  f.activity.accept(event('working', null, 'agent-1'))
  f.activity.accept(event('working', null, 'agent-2'))
  f.set(files({ 'lib/main.dart': 'new-main', 'lib/ui.dart': 'new-ui' }))
  f.activity.accept(event('done', null, 'agent-1'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 0)
  f.activity.accept(event('done', 'unknown', 'agent-2'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  assert.equal((f.calls[0] as any).mode, 'restart')
  f.auto.dispose()
})

test('re-entering working before stabilization prevents an intermediate refresh', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  f.activity.accept(event('working'))
  f.set(file('intermediate'))
  f.activity.accept(event('done', null))
  f.activity.accept(event('working'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 0)
  f.set(file('final'))
  f.activity.accept(event('done', null))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  assert.equal((f.calls[0] as any).mode, 'restart')
  f.auto.dispose()
})

test('unconfirmed completion without file changes does not refresh', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  f.activity.accept(event('working'))
  f.activity.accept(event('done', 'unknown'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 0)
  assert.equal((await f.auto.state('workspace-a', null)).status, 'idle')
  f.auto.dispose()
})

test('waiting and blocked agents keep the shared cycle waiting', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  const state = () => f.auto.state('workspace-a', null)
  f.activity.accept(event('working', null, 'agent-1'))
  f.activity.accept(event('working', null, 'agent-2'))
  f.set(file('changed'))
  f.activity.accept(event('waiting', null, 'agent-2'))
  assert.equal((await state()).status, 'waiting')
  assert.equal((await state()).reasonCode, 'waiting_for_agent')
  f.activity.accept(event('blocked', null, 'agent-2'))
  assert.equal((await state()).status, 'waiting')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 0)
  f.activity.accept(event('done', null, 'agent-2'))
  f.activity.accept(event('done', 'success', 'agent-1'))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(f.calls.length, 1)
  f.auto.dispose()
})

test('cancellation or error of one participant aborts the shared cycle', async () => {
  const f = makeFixture()
  await new Promise(resolve => setImmediate(resolve))
  const state = () => f.auto.state('workspace-a', null)
  for (const outcome of ['cancelled', 'error'] as const) {
    f.activity.accept(event('working', null, 'agent-1'))
    f.activity.accept(event('working', null, 'agent-2'))
    f.set(file(`changed-${outcome}`))
    f.activity.accept(event('done', outcome, 'agent-1'))
    assert.equal((await state()).status, 'error')
    assert.equal((await state()).reasonCode, 'agent_failed')
    f.activity.accept(event('done', 'success', 'agent-2'))
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(f.calls.length, 0)
  }
  f.auto.dispose()
})
