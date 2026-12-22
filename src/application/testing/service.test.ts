import assert from 'node:assert/strict'
import test from 'node:test'
import { createTestingService } from './service.ts'
import type { TestSnapshot } from '../../contracts/testing.ts'

const snapshot = (state: string): TestSnapshot => ({ state: state as TestSnapshot['state'], files: [], summary: { total: 0, passed: 0, failed: 0, skipped: 0, running: 0, time: null }, coverage: null, logs: [], scope: { name: null, files: null, coverage: false, device: null, failed: 0 }, failed: [] })

test('testing service keeps runs isolated by workspace and validates the focused package', async () => {
  const runs: Array<{ state: string; value: TestSnapshot; start(): void; cancel(): void }> = []
  let currentWorkspaceId = 'one'
  const service = createTestingService({
    workspace: { current: async () => ({ id: currentWorkspaceId, path: `/${currentWorkspaceId}`, mode: 'debug', sdkPath: '' }), currentWorkspaceId: () => currentWorkspaceId, packageName: () => 'app' },
    files: { find: () => ['test/a_test.dart'] },
    sdk: () => 'flutter',
    execute: { start: (_plan, input) => { const run = { state: 'running', value: snapshot('running'), start() { input.notify() }, cancel() { this.state = 'cancelling'; this.value = snapshot('cancelling') }, finished: Promise.resolve(snapshot('passed')), snapshot() { return this.value } }; runs.push(run); return run } },
    onChange() {}
  })
  const result = await service.start({ workspaceId: 'one', packageName: 'app', scope: { files: ['test/a_test.dart'] } })
  assert.equal(result.state, 'running')
  assert.equal((await service.tests()).files[0], 'test/a_test.dart')
  await assert.rejects(() => service.start({ workspaceId: 'other', packageName: 'app', scope: {} }))
  assert.equal(service.cancel('one').state, 'cancelling')
  currentWorkspaceId = 'other'
  assert.throws(() => service.cancel('one'), /No tests are running in this workspace\./)
  assert.equal(runs.length, 1)
})
