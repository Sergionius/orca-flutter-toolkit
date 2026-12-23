import assert from 'node:assert/strict'
import test from 'node:test'
import { INSTRUCTION_END, INSTRUCTION_START, analyzeInstructions, managedBlock, previewInstructions, removeManagedBlock } from './instructions.ts'

test('instruction template is compact, versioned and contains the agent safety rules', () => {
  const block = managedBlock('AGENTS.md')
  assert.match(block, new RegExp(INSTRUCTION_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(block, /flutter-toolkit:version=1/)
  assert.match(block, /status --json/)
  assert.match(block, /second `flutter run`/)
  assert.match(block, new RegExp(INSTRUCTION_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('analysis distinguishes missing, current, modified, corrupt and outdated blocks', () => {
  const current = managedBlock('CLAUDE.md')
  assert.equal(analyzeInstructions('CLAUDE.md', null, 'missing').status, 'missing')
  assert.equal(analyzeInstructions('CLAUDE.md', `before\n${current}\nafter`, 'current').status, 'current')
  assert.equal(analyzeInstructions('CLAUDE.md', current.replace('do not start', 'must not start'), 'modified').status, 'modified')
  assert.equal(analyzeInstructions('CLAUDE.md', `${current}\n${current}`, 'duplicate').status, 'corrupt')
  assert.equal(analyzeInstructions('CLAUDE.md', current.replace('version=1', 'version=0'), 'old').status, 'outdated')
})

test('preview preserves user content and CRLF while modified blocks remain unchanged', () => {
  const content = `User section\r\n${managedBlock('AGENTS.md').replaceAll('\n', '\r\n')}\r\nKeep this\r\n`
  const result = previewInstructions('AGENTS.md', content, 'rev')
  assert.equal(result.status, 'current')
  assert.match(result.nextContent, /User section\r\n/)
  assert.match(result.nextContent, /Keep this\r\n/)
  assert.ok(!result.nextContent.includes('\n') || result.nextContent.includes('\r\n'))
  const modified = previewInstructions('AGENTS.md', content.replace('Keep this', 'Changed'), 'rev')
  assert.equal(modified.nextContent, content.replace('Keep this', 'Changed'))
})

test('removal only deletes an otherwise empty managed file', () => {
  const block = managedBlock('AGENTS.md') + '\n'
  assert.deepEqual(removeManagedBlock('AGENTS.md', block, 'rev'), { nextContent: '', removable: true, deleteFile: true })
  const withUser = `Keep\n${block}`
  const result = removeManagedBlock('AGENTS.md', withUser, 'rev')
  assert.equal(result.removable, true)
  assert.equal(result.deleteFile, false)
  assert.match(result.nextContent, /^Keep/)
})

test('removal restores appended blocks byte-exactly, including a missing final newline', () => {
  const block = managedBlock('CLAUDE.md')
  const original = 'user rules\nlast line without newline'
  assert.equal(removeManagedBlock('CLAUDE.md', `${original}\n${block}\n`, 'rev').nextContent, original)
  const withFinalNewline = 'user rules\n'
  assert.equal(removeManagedBlock('CLAUDE.md', `${withFinalNewline}\n${block}\n`, 'rev').nextContent, withFinalNewline)
  const replaced = `intro\n${block}\noutro`
  assert.equal(removeManagedBlock('CLAUDE.md', replaced, 'rev').nextContent, 'intro\n\noutro')
})
