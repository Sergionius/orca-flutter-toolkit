import assert from 'node:assert/strict'
import test from 'node:test'
import { createWidgetFeedbackAgents } from './widget-feedback.ts'

function adapter(list: () => Promise<any>) {
  let listener: ((workspaceId: string | null) => void) | null = null
  return {
    list,
    send: async () => ({ accepted: true }),
    subscribe(value: (workspaceId: string | null) => void) { listener = value; return () => { listener = null } },
    dispose() {},
    refresh(workspaceId: string | null) { listener?.(workspaceId) }
  }
}

test('keeps unavailable workspace results safe and does not expose terminal ids', async () => {
  const source = adapter(async () => ({ workspaceVerified: false, agents: [] }))
  const service = createWidgetFeedbackAgents({ adapter: source, currentWorkspace: () => 'workspace' })
  const snapshot = await service.list('workspace')
  assert.equal(snapshot.status, 'unavailable')
  assert.equal(snapshot.agents.length, 0)
})

test('drops stale agent responses and exposes only the panel recipient contract', async () => {
  let resolveFirst!: (value: any) => void
  const first = new Promise((resolve) => { resolveFirst = resolve })
  const source = adapter(() => first)
  const service = createWidgetFeedbackAgents({ adapter: source, currentWorkspace: () => 'workspace' })
  const pending = service.list('workspace')
  const second = service.list('workspace')
  resolveFirst({ workspaceVerified: true, agents: [{ id: 'terminal:s1', terminalId: 'secret-terminal', label: 'Pi', agent: 'Pi', state: 'done', sessionId: 's1', canSend: true }] })
  await Promise.all([pending, second])
  const snapshot = service.snapshot('workspace')
  assert.deepEqual(snapshot.agents, [{ id: 'terminal:s1', label: 'Pi', agent: 'Pi', state: 'done', sessionId: 's1', canSend: true }])
})
