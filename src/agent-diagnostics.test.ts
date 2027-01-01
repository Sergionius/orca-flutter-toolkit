import test from 'node:test'
import assert from 'node:assert/strict'
import { createRunLogHistory } from './domain/run/logs.ts'
import type { ManagedRun } from './application/run/ports.ts'
import type { AgentIntegrationState } from './contracts/agent.ts'
import { agentCommand } from './adapters/agent/server.ts'

function runWith(features: Partial<AgentIntegrationState['features']> = {}, options: { refresh?: boolean; lines?: string[] } = {}) {
  const history = createRunLogHistory('run-1')
  for (const line of options.lines ?? []) history.add(line)
  const integration: AgentIntegrationState = { workspaceId: 'ws', packageName: 'app', mode: 'smart', status: 'idle', reason: null, reasonCode: null, refreshAvailable: true, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: 'available', agentBridge: 'enabled', features: { agentAutoVerification: true, agentScreenshots: true, agentErrorDetection: true, agentAutomaticErrorFeedback: true, agentNetworkInspector: true, agentWidgetVisualFeedback: true, ...features } }
  const boundaryId = history.bounds().lastId
  const run = {
    root: '/tmp/app', state: 'running', mode: 'debug', progress: '', error: '', title: 'Run', deviceId: 'iphone', device: 'iPhone', appId: null, started: true, supportsRestart: true, done: false, links: {}, history,
    get logs() { return history.logs },
    agentIntegration: async () => integration,
    lastRefresh: () => options.refresh ? { operationId: 'refresh-1', generation: 1, mode: 'reload', historyId: history.id, boundaryId, at: 1, sources: ['cli'] } : null,
    captureScreenshot: async () => ({ path: '/tmp/x.png', bytes: 10, workspaceId: 'ws', packageName: 'app' }),
    refresh: async () => ({ message: 'ok' }), restart: async () => 'ok', stop: async () => {}, signal: () => {}
  } as unknown as ManagedRun
  return { run, history }
}

test('verify reports the post-refresh errors with their stack and the refresh it belongs to', async () => {
  const { run, history } = runWith({}, { refresh: true, lines: ['flutter: started'] })
  history.add('A RenderFlex overflowed by 12 pixels on the bottom.')
  history.add('══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞\nThe following assertion was thrown building Home:\n#0 build (file:///app/home.dart:5:3)')
  const reply = await agentCommand(run, 'verify') as Record<string, unknown>
  assert.equal(reply.status, 'errors')
  assert.equal(reply.operationId, 'refresh-1')
  assert.equal(reply.since, 'refresh')
  assert.equal((reply.errors as Array<{ message: string }>).length, 2)
  assert.match(String((reply.errors as Array<{ stack: string[] }>)[1].stack[0]), /home\.dart:5:3/)
})

test('verify waits without a confirmed refresh, distinguishes no data, and never hides that distinction', async () => {
  const waiting = await agentCommand(runWith().run, 'verify') as Record<string, unknown>
  assert.equal(waiting.status, 'waiting')
  const silent = await agentCommand(runWith({}, { refresh: true }).run, 'verify') as Record<string, unknown>
  assert.equal(silent.status, 'no_data')
  const quiet = runWith({}, { refresh: true, lines: ['flutter: ready'] })
  quiet.history.add('flutter: frame built')
  assert.equal((await agentCommand(quiet.run, 'verify') as Record<string, unknown>).status, 'observed')
  // errors without a refresh counts from the Run start
  const sinceRun = await agentCommand(runWith({}, { lines: ['flutter: frame built'] }).run, 'errors') as Record<string, unknown>
  assert.equal(sinceRun.since, 'run')
  assert.equal(sinceRun.status, 'clean')
})

test('a disabled switch closes its channel and verification stops carrying error texts', async () => {
  const { run, history } = runWith({ agentErrorDetection: false }, { refresh: true, lines: ['flutter: started'] })
  history.add('Exception: boom\nsecret detail')
  await assert.rejects(agentCommand(run, 'errors'), /"agentErrorDetection" is disabled/)
  const verify = await agentCommand(run, 'verify') as Record<string, unknown>
  assert.equal(verify.status, 'no_data')
  assert.deepEqual(verify.errors, [])
  assert.equal(verify.errorsHidden, true)
  assert.equal(JSON.stringify(verify).includes('secret'), false)
  await assert.rejects(agentCommand(runWith({ agentAutoVerification: false }).run, 'verify'), /"agentAutoVerification" is disabled/)
  await assert.rejects(agentCommand(runWith({ agentScreenshots: false }).run, 'screenshot'), /"agentScreenshots" is disabled/)
  await assert.rejects(agentCommand(runWith({ agentNetworkInspector: false }).run, 'network'), /"agentNetworkInspector" is disabled/)
})

test('screenshot returns the Run-owned artifact and network reports an explicit unsupported state', async () => {
  const shot = await agentCommand(runWith().run, 'screenshot') as Record<string, unknown>
  assert.equal((shot.artifact as { path: string }).path, '/tmp/x.png')
  assert.match(String(shot.note), /deleted with the Run/)
  const network = await agentCommand(runWith().run, 'network') as Record<string, unknown>
  assert.equal(network.status, 'unsupported')
  const status = await agentCommand(runWith({}, { lines: ['Exception: x'] }).run, 'status') as Record<string, unknown>
  assert.equal(status.newErrors, 1)
  const hidden = await agentCommand(runWith({ agentErrorDetection: false }, { lines: ['Exception: x'] }).run, 'status') as Record<string, unknown>
  assert.equal(hidden.newErrors, undefined)
})
