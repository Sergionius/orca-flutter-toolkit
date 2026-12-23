import assert from 'node:assert/strict'
import test from 'node:test'
import { createInstructionSetup } from './instruction-setup.ts'
import type { InstructionFilesPort } from './ports.ts'

test('instruction setup independently selects files and defaults to workspace', async () => {
  const calls: unknown[] = []
  const port: InstructionFilesPort = {
    preview: async (target, files) => { calls.push(['preview', target, files]); return { target: target.location ?? 'workspace', paths: [], files: [] } },
    apply: async () => ({ applied: [], rejected: [], refreshRequired: [] }),
    remove: async (target, files) => { calls.push(['remove', target, files]); return { applied: [], rejected: [], refreshRequired: [] } }
  }
  const setup = createInstructionSetup(port)
  await setup.preview({ workspaceRoot: '/workspace', packageRoot: '/workspace/app' }, { agents: true, claude: false })
  await setup.remove({ workspaceRoot: '/workspace', packageRoot: '/workspace/app', location: 'package' }, { agents: false, claude: true })
  assert.deepEqual(calls, [
    ['preview', { workspaceRoot: '/workspace', packageRoot: '/workspace/app', location: 'workspace' }, ['AGENTS.md']],
    ['remove', { workspaceRoot: '/workspace', packageRoot: '/workspace/app', location: 'package' }, ['CLAUDE.md']]
  ])
  assert.throws(() => setup.preview({ workspaceRoot: '/workspace' }, { agents: false, claude: false }), /Select at least one/)
})
