import assert from 'node:assert/strict'
import test from 'node:test'
import { createConfigurationService } from './service.ts'

function fixture() {
  let selected: string | null = null
  let text: string | null = '{"configurations":[{"type":"dart","name":"Dev","args":[]}]}'
  const files = {
    read: (_root: string, file = 'launch.json') => file === 'launch.json' ? text : null,
    preview: (_root: string, current: string | null, input: { configuration?: unknown }) => ({ text: current ?? '{}', jsonc: false, created: current === null, count: 1, linked: false, linkTarget: null }),
    write: (_root: string, _current: string | null, result: { text: string }) => { text = result.text }
  }
  return {
    service: createConfigurationService({ workspace: { current: async () => ({ id: 'A', path: '/workspace' }) }, files, preferences: { selected: () => selected, remember: async (_id, value) => { selected = value } } }),
    selected: () => selected
  }
}

test('configuration application service projects files and selection', async () => {
  const { service, selected } = fixture()
  assert.equal((await service.configurations()).configurations[0].name, 'Dev')
  assert.equal(await service.selectConfiguration('Dev', 'A'), 'Configuration: Dev')
  assert.equal(selected(), 'Dev')
  await assert.rejects(service.selectConfiguration('Dev', 'B'), /Workspace changed/)
})

test('configuration application service preserves dry-run and removes selection', async () => {
  const { service } = fixture()
  const original = '{"configurations":[{"type":"dart","name":"Dev","args":[]}]}'
  const result = await service.writeLaunchConfiguration({ workspaceId: 'A', expected: original, configuration: { name: 'Dev' }, dryRun: true })
  assert.equal(result.created, false)
  assert.equal(result.text, original)
  assert.equal((await service.configurations()).text, original)
})
