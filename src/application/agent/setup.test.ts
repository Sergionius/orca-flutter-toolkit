import assert from 'node:assert/strict'
import test from 'node:test'
import { createAgentSetup } from './setup.ts'
import type { CliSetup, InstructionSetup } from './ports.ts'

const cliStatus = { state: 'absent' as const, version: null, expectedVersion: '1.11.0', commandPath: '/home/.local/bin/flutter-toolkit', pathCommand: null, pathReady: false, node: { available: true, version: 'v24.0.0' }, sourceRoot: '/plugin' }
const instruction = { target: 'workspace' as const, paths: ['/workspace/AGENTS.md'], files: [{ file: 'AGENTS.md' as const, path: '/workspace/AGENTS.md', state: 'missing' as const, revision: 'before', preview: 'managed', nextContent: 'managed' }] }

test('agent setup combines CLI and instruction diagnostics and gates apply on a preview', async () => {
  const calls: string[] = []
  const cli: CliSetup = {
    status: async () => cliStatus,
    install: async () => { calls.push('install'); return { status: { ...cliStatus, state: 'installed' as const, version: '1.11.0' }, installed: true, message: 'installed' } },
    remove: async () => { calls.push('remove'); return { status: cliStatus, installed: false, message: 'removed' } }
  }
  const files: InstructionSetup = {
    preview: async () => { calls.push('preview'); return instruction },
    apply: async () => { calls.push('apply'); return { applied: ['/workspace/AGENTS.md'], rejected: [], refreshRequired: [] } },
    remove: async () => { calls.push('remove-instructions'); return { applied: [], rejected: [], refreshRequired: [] } }
  }
  const setup = createAgentSetup({ cli, instructions: files, workspace: async () => ({ id: 'ws', path: '/workspace/app', workspaceRoot: '/workspace', mode: 'debug', sdkPath: '', flutter: 'flutter', dart: 'dart' }), packageName: () => 'app' })
  const preview = await setup.prepare({ cli: true, agents: true, claude: false, location: 'workspace' })
  assert.equal(preview.workspaceId, 'ws')
  assert.equal(preview.instruction?.files[0].file, 'AGENTS.md')
  assert.equal(calls.join(','), 'preview')
  const result = await setup.apply({ workspaceId: 'ws', packageName: 'app', previewId: preview.id })
  assert.equal(result.cli?.installed, true)
  assert.deepEqual(calls, ['preview', 'install', 'apply'])
  const update = await setup.update(preview.request)
  const remove = await setup.remove(preview.request)
  assert.deepEqual(calls.slice(3), ['preview', 'preview'])
  assert.equal(remove.request.remove, true)
  await assert.rejects(() => setup.apply({ previewId: update.id }), /stale/)
  await setup.apply({ previewId: remove.id })
  assert.deepEqual(calls.slice(-2), ['remove', 'remove-instructions'])
  await assert.rejects(() => setup.apply({ workspaceId: 'ws', packageName: 'app', previewId: preview.id }), /stale/)
})

test('agent setup rejects a preview after the workspace or package changes', async () => {
  const setup = createAgentSetup({
    cli: { status: async () => cliStatus, install: async () => ({ status: cliStatus, installed: false, message: '' }), remove: async () => ({ status: cliStatus, installed: false, message: '' }) },
    instructions: { preview: async () => instruction, apply: async () => ({ applied: [], rejected: [], refreshRequired: [] }), remove: async () => ({ applied: [], rejected: [], refreshRequired: [] }) },
    workspace: async () => ({ id: 'ws', path: '/workspace/app', workspaceRoot: '/workspace', mode: 'debug', sdkPath: '', flutter: 'flutter', dart: 'dart' }), packageName: () => 'app'
  })
  const preview = await setup.prepare({ cli: false, agents: true, claude: false, location: 'package' })
  await assert.rejects(() => setup.apply({ workspaceId: 'other', packageName: 'app', previewId: preview.id }), /Workspace changed/)
})
