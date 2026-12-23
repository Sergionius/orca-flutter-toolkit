import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentActivity } from './activity.ts'
import type { AgentActivityEvent } from './ports.ts'

const event = (patch: Partial<AgentActivityEvent> = {}): AgentActivityEvent => ({
  workspaceId: 'workspace-a',
  agentId: 'session:s1',
  paneKey: 'pane-a',
  terminalId: 'terminal-a',
  sessionId: 's1',
  state: 'working',
  status: 'working',
  outcome: null,
  receivedAt: 10,
  stateStartedAt: 10,
  ...patch
})

test('keeps normalized activity per workspace and accepts newer states', () => {
  const activity = createAgentActivity()
  assert.equal(activity.accept(event()), true)
  assert.equal(activity.accept(event({ state: 'waiting', status: 'waiting', receivedAt: 20, stateStartedAt: 20 })), true)
  assert.deepEqual(activity.current('workspace-a').map((item) => item.status), ['waiting'])
  assert.deepEqual(activity.current('workspace-b'), [])
})

test('rejects duplicate and out-of-order events', () => {
  const activity = createAgentActivity()
  const newer = event({ state: 'done', status: 'success', outcome: 'success', receivedAt: 30, stateStartedAt: 30 })
  assert.equal(activity.accept(newer), true)
  assert.equal(activity.accept(newer), false)
  assert.equal(activity.accept(event({ receivedAt: 20, stateStartedAt: 20 })), false)
})

test('preserves waiting, cancellation, error and repeated-request transitions', () => {
  const activity = createAgentActivity()
  assert.equal(activity.accept(event({ state: 'working', receivedAt: 1, stateStartedAt: 1 })), true)
  assert.equal(activity.accept(event({ state: 'waiting', status: 'waiting', receivedAt: 2, stateStartedAt: 2 })), true)
  assert.equal(activity.accept(event({ state: 'working', status: 'working', receivedAt: 3, stateStartedAt: 3 })), true)
  assert.equal(activity.accept(event({ state: 'done', status: 'cancelled', outcome: 'cancelled', receivedAt: 4, stateStartedAt: 4 })), true)
  assert.equal(activity.accept(event({ state: 'working', status: 'working', receivedAt: 5, stateStartedAt: 5 })), true)
  assert.equal(activity.accept(event({ state: 'done', status: 'error', outcome: 'error', receivedAt: 6, stateStartedAt: 6 })), true)
  assert.equal(activity.current('workspace-a')[0].status, 'error')
})

test('allows a reused terminal to start a new session', () => {
  const activity = createAgentActivity()
  assert.equal(activity.accept(event({ agentId: 'terminal:terminal-a:pane:pane-a', sessionId: null })), true)
  assert.equal(activity.accept(event({ agentId: 'terminal:terminal-a:pane:pane-a', sessionId: null, receivedAt: 50, stateStartedAt: 50 })), true)
})

test('does not leak state across workspace or after disposal', () => {
  const activity = createAgentActivity()
  activity.accept(event())
  activity.accept(event({ workspaceId: 'workspace-b', agentId: 'session:s2' }))
  activity.clear('workspace-a')
  assert.deepEqual(activity.current('workspace-a'), [])
  assert.equal(activity.current('workspace-b').length, 1)
  activity.dispose()
  assert.deepEqual(activity.current('workspace-b'), [])
})
