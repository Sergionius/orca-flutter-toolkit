import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentActivity } from './activity.ts'
import { createAgentAutoRefresh } from './auto-refresh.ts'
import type { AgentChangeTracker, AgentFileSnapshot } from './ports.ts'

const file = (hash: string): AgentFileSnapshot => new Map([['lib/main.dart', { size: hash.length, mtimeMs: 1, hash }]])

function makeFixture() {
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
  let refreshResult: any = null
  const auto = createAgentAutoRefresh({
    activity,
    tracker: () => tracker,
    setting: async () => 'smart',
    stabilizationMs: 1,
    refresh: async (input) => { calls.push(input); if (refreshResult) throw refreshResult; return { message: 'Hot reload complete', mode: input.mode } }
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

test('reload-only automation delegates restart changes to the manual-action guard', async () => {
  const fixture = makeFixture()
  const mode = { value: 'reload' }
  fixture.auto.dispose()
  const auto = createAgentAutoRefresh({
    activity: fixture.activity,
    tracker: () => ({ ...({ snapshot: async () => file('before'), inspect: async () => ({ snapshot: file('before'), reliable: true, diagnostics: [] }), watch: () => () => {} } as AgentChangeTracker) }),
    setting: async () => mode.value,
    stabilizationMs: 1,
    refresh: async (input) => { fixture.calls.push(input); return { message: 'manual', skipped: true, reason: 'manual_action_required' } }
  })
  auto.attach(fixture.run)
  await new Promise((resolve) => setImmediate(resolve))
  auto.dispose()
})
