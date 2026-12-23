import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInstructionFiles } from './instruction-files.ts'
import { managedBlock } from '../../domain/agent/instructions.ts'

test('instruction files preview and apply preserve content, modes and reject stale previews', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flutter-toolkit-instructions-'))
  const path = join(root, 'AGENTS.md')
  await writeFile(path, 'Team rules\n', { mode: 0o640 })
  const files = createInstructionFiles()
  const preview = await files.preview({ workspaceRoot: root }, ['AGENTS.md', 'CLAUDE.md'])
  assert.deepEqual(preview.files.map((file) => file.state), ['missing', 'missing'])
  const result = await files.apply(preview)
  assert.deepEqual(result.applied, [path, join(root, 'CLAUDE.md')])
  assert.equal((await readFile(path, 'utf8')).startsWith('Team rules\n'), true)
  const stale = await files.preview({ workspaceRoot: root }, ['AGENTS.md'])
  await writeFile(path, 'changed by user\n')
  const rejected = await files.apply(stale)
  assert.deepEqual(rejected.refreshRequired, [path])
})

test('instruction files reject symlinks and targets outside the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flutter-toolkit-instructions-'))
  const outside = await mkdtemp(join(tmpdir(), 'flutter-toolkit-outside-'))
  await writeFile(join(outside, 'AGENTS.md'), managedBlock('AGENTS.md'))
  await symlink(join(outside, 'AGENTS.md'), join(root, 'AGENTS.md'))
  const files = createInstructionFiles()
  await assert.rejects(() => files.preview({ workspaceRoot: root }, ['AGENTS.md']), /symbolic link/)
  await assert.rejects(() => files.preview({ workspaceRoot: root, packageRoot: outside, location: 'package' }, ['AGENTS.md']), /selected workspace/)
})

test('removal preserves user content and removes only an owned empty file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flutter-toolkit-instructions-'))
  const path = join(root, 'AGENTS.md')
  await writeFile(path, `User rules\n\n${managedBlock('AGENTS.md')}\n`) // the exact shape apply writes after content that ends with a newline
  const files = createInstructionFiles()
  const kept = await files.remove({ workspaceRoot: root }, ['AGENTS.md'])
  assert.deepEqual(kept.applied, [path])
  assert.equal(await readFile(path, 'utf8'), 'User rules\n')
  await writeFile(path, managedBlock('AGENTS.md') + '\n')
  const deleted = await files.remove({ workspaceRoot: root }, ['AGENTS.md'])
  assert.deepEqual(deleted.applied, [path])
  await assert.rejects(() => readFile(path))
})
