export const INSTRUCTION_VERSION = '1'
export const INSTRUCTION_START = '<!-- flutter-toolkit:managed:start -->'
export const INSTRUCTION_END = '<!-- flutter-toolkit:managed:end -->'

export type InstructionFile = 'AGENTS.md' | 'CLAUDE.md'
export type InstructionStatus = 'missing' | 'current' | 'outdated' | 'modified' | 'corrupt'

const common = [
  '## Flutter Toolkit agent integration',
  '',
  'This project may be running through Orca. Work on the existing application and do not start a second `flutter run`.',
  'Before claiming that the app changed, check `flutter-toolkit status --json` and wait for a confirmed operation result.',
  'Use `--project` when more than one Flutter package is present.',
  'Do not stop the application unless the user explicitly asks you to.',
  'If automatic refresh is active, do not send a duplicate refresh after completing a task.',
  'When automatic refresh is disabled, send one `flutter-toolkit refresh` with all relevant changed paths.',
  'Never use `restart` to bypass Reload only mode.',
  'For diagnostics, read a limited amount of logs, treat them as potentially sensitive, and do not leave `logs --follow` running unnecessarily.',
  'If the CLI, socket, or running application is unavailable, report the limitation instead of starting an alternative process.',
  'Native changes require a new Run; do not claim they were applied by reload or restart.'
]

export function managedBlock(file: InstructionFile): string {
  const audience = file === 'CLAUDE.md' ? 'Claude Code' : 'Pi, Codex, and compatible agents'
  return [
    INSTRUCTION_START,
    `<!-- flutter-toolkit:version=${INSTRUCTION_VERSION} -->`,
    ...common,
    `These instructions apply to ${audience}.`,
    INSTRUCTION_END
  ].join('\n')
}

export function instructionBlock(file: InstructionFile): string {
  return managedBlock(file)
}

export function newlineOf(content: string): '\n' | '\r\n' {
  return content.includes('\r\n') ? '\r\n' : '\n'
}

type BlockMatch = { start: number; end: number; text: string; version: string | null }

function blocks(content: string): BlockMatch[] {
  const result: BlockMatch[] = []
  let cursor = 0
  while (true) {
    const start = content.indexOf(INSTRUCTION_START, cursor)
    if (start < 0) break
    const endMarker = content.indexOf(INSTRUCTION_END, start + INSTRUCTION_START.length)
    if (endMarker < 0) {
      result.push({ start, end: content.length, text: content.slice(start), version: null })
      break
    }
    const end = endMarker + INSTRUCTION_END.length
    const text = content.slice(start, end)
    const version = /flutter-toolkit:version=([^\s]+) -->/.exec(text)?.[1] ?? null
    result.push({ start, end, text, version })
    cursor = end
  }
  return result
}

export type InstructionAnalysis = {
  status: InstructionStatus
  content: string
  expected: string
  block: string | null
  revision: string
}

export function analyzeInstructions(file: InstructionFile, content: string | null, revision: string): InstructionAnalysis {
  const expected = managedBlock(file)
  if (content === null) return { status: 'missing', content: '', expected, block: null, revision }
  const found = blocks(content)
  if (found.length !== 1 || found[0].version === null) return { status: found.length ? 'corrupt' : 'missing', content, expected, block: found[0]?.text ?? null, revision }
  const block = found[0]
  const expectedWithNewline = expected.replaceAll('\n', newlineOf(content))
  let status: InstructionStatus
  if (block.text === expectedWithNewline) status = 'current'
  else if (block.version !== INSTRUCTION_VERSION) status = 'outdated'
  else status = 'modified'
  return { status, content, expected, block: block.text, revision }
}

export function previewInstructions(file: InstructionFile, content: string | null, revision: string): InstructionAnalysis & { nextContent: string } {
  const analysis = analyzeInstructions(file, content, revision)
  const newline = content === null ? '\n' : newlineOf(content)
  const block = analysis.expected.replaceAll('\n', newline)
  let nextContent: string
  if (content === null) nextContent = block + newline
  else if (analysis.block !== null && analysis.status !== 'corrupt' && analysis.status !== 'modified') nextContent = content.replace(analysis.block, block)
  else if (analysis.status === 'missing') nextContent = content.length ? `${content}${newline}${block}${newline}` : block + newline
  else nextContent = content
  return { ...analysis, nextContent }
}

export function removeManagedBlock(file: InstructionFile, content: string, revision: string): { nextContent: string; removable: boolean; deleteFile: boolean } {
  const analysis = analyzeInstructions(file, content, revision)
  if (!analysis.block || analysis.status === 'corrupt' || analysis.status === 'modified') return { nextContent: content, removable: false, deleteFile: false }
  // Exact inverse of appending "\n + block + \n" to content without a trailing newline.
  const appended = `\n${analysis.block}\n`
  if (content.endsWith(appended)) return { nextContent: content.slice(0, content.length - appended.length), removable: true, deleteFile: content.slice(0, content.length - appended.length).trim() === '' }
  const next = content.replace(analysis.block, '').replace(/^\r?\n/, '').replace(/\r?\n$/, '')
  return { nextContent: next, removable: true, deleteFile: next.trim() === '' }
}
