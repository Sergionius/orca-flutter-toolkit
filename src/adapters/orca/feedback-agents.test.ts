import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeedbackAgentsAdapter } from './feedback-agents.ts'

function host(apiMinor: number, agents: unknown[], contexts: (string | undefined)[] = ['workspace', 'workspace']) {
  let contextIndex = 0
  const listeners = new Map<string, (payload: unknown) => void>()
  const calls: { method: string; input: unknown }[] = []
  const orca = {
    api: { major: 1, minor: apiMinor },
    host: {
      has: (method: string) => method === 'agents.list',
      call: async (method: string, input: unknown) => {
        calls.push({ method, input })
        if (method === 'workspace.readContext') return { workspaceId: contexts[Math.min(contextIndex++, contexts.length - 1)] }
        if (method === 'terminal.sendText') return { accepted: true }
        return { agents }
      }
    },
    events: { on: (event: string, listener: (payload: unknown) => void) => { listeners.set(event, listener); return { dispose() {} } } }
  } as any
  return { orca, calls, emit: (event: string, payload: unknown) => listeners.get(event)?.(payload) }
}

test('lists only supported agents with terminals and deduplicates terminal ids', async () => {
  const fixture = host(10, [
    { terminalId: 'pi-terminal', title: 'Pi one', agent: 'pi', state: 'done', stateStartedAt: 1, sessionId: 's1' },
    { terminalId: 'pi-terminal', title: 'duplicate', agent: 'pi', state: 'working', stateStartedAt: 2, sessionId: 's2' },
    { terminalId: 'codex-terminal', title: null, agent: 'codex', state: 'working', stateStartedAt: 1, sessionId: 'c1' },
    { terminalId: null, title: 'shell', agent: 'pi', state: 'done', stateStartedAt: 1 },
    { terminalId: 'shell-terminal', title: 'shell', agent: null, state: 'done', stateStartedAt: 1 }
  ])
  const result = await createFeedbackAgentsAdapter(fixture.orca).list('workspace')
  assert.equal(result.workspaceVerified, true)
  assert.deepEqual(result.agents.map((agent) => ({ id: agent.id, agent: agent.agent, canSend: agent.canSend })), [
    { id: 'pi-terminal:s1', agent: 'Pi', canSend: true },
    { id: 'codex-terminal:c1', agent: 'Codex', canSend: false }
  ])
  assert.deepEqual(fixture.calls, [{ method: 'agents.list', input: { workspaceId: 'workspace' } }])
})

test('legacy host verifies focus before and after the focused-workspace list', async () => {
  const fixture = host(9, [{ terminalId: 'claude-terminal', title: 'Claude', agent: 'claude code', state: 'done', stateStartedAt: 1 }])
  const result = await createFeedbackAgentsAdapter(fixture.orca).list('workspace')
  assert.equal(result.workspaceVerified, true)
  assert.deepEqual(fixture.calls.map((call) => call.method), ['workspace.readContext', 'agents.list', 'workspace.readContext'])
  assert.deepEqual(fixture.calls[1].input, {})
})

test('revalidates the selected session immediately before sending one intact Markdown message', async () => {
  const fixture = host(10, [{ terminalId: 'pi-terminal', title: 'Pi', agent: 'pi', state: 'done', stateStartedAt: 1, sessionId: 's1' }])
  const adapter = createFeedbackAgentsAdapter(fixture.orca)
  const result = await adapter.send('workspace', 'pi-terminal:s1', '## Flutter UI Feedback\\n\\nRequest:\\nline one\\nline two')
  assert.deepEqual(result, { accepted: true })
  assert.deepEqual(fixture.calls.map((call) => call.method), ['agents.list', 'terminal.sendText'])
  assert.deepEqual(fixture.calls[1].input, { terminalId: 'pi-terminal', text: '## Flutter UI Feedback\\n\\nRequest:\\nline one\\nline two', enter: true })
})

test('legacy host rejects a focus change and emits workspace updates', async () => {
  const fixture = host(9, [{ terminalId: 'pi-terminal', title: 'Pi', agent: 'pi', state: 'done', stateStartedAt: 1 }], ['workspace', 'other'])
  const adapter = createFeedbackAgentsAdapter(fixture.orca)
  assert.equal((await adapter.list('workspace')).workspaceVerified, false)
  let changed: string | null = null
  adapter.subscribe((workspaceId) => { changed = workspaceId })
  fixture.emit('agent.status.changed', { workspaceId: 'workspace' })
  assert.equal(changed, 'workspace')
})
