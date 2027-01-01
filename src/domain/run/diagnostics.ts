import { redactLine } from '../devices/logs.ts'

// New Flutter errors after a refresh, grouped for a person and for an agent.
// Records are app log lines; Flutter prints exceptions and overflows through debugPrint, so the
// level alone never decides: the text does.
export type DiagnosticKind = 'overflow' | 'exception' | 'flutter.error' | 'error' | 'unknown'
export type Diagnostic = {
  kind: DiagnosticKind
  fingerprint: string
  message: string
  stack: string[]
  context: string[]
  count: number
  firstId: number
  lastId: number
}

export type DiagnosticSource = { id?: number; message: string; level?: string }

const MAX_MESSAGE = 400
const MAX_STACK = 12
const MAX_CONTEXT = 6
const MAX_DIAGNOSTICS = 20

const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
const BANNER = /^(?:[═─╡╞╔╚╪]|.*(EXCEPTION CAUGHT|error-causing widget|rendering library|widgets library|services library).*)$/
const STACK = /^["\x27]?(?:#\d+\s+\S.*|package:\S+:\d+(?::\d+)?|file:\/\/\/\S+:\d+|dart:\S+:\d+|(?:async|async\*))["\x27]?$/
const ERROR_TEXT = /(flutter\.error|exception|error:|renderflex overflow|overflowed by|assertion|state error|was thrown)/i

export const isDiagnosticText = (message: string): boolean => ERROR_TEXT.test(message)

export function cleanDiagnosticText(value: string): string {
  return value.replace(ANSI, '').replace(/\b(?:https?|wss?):\/\/\S+/gi, '[link]').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
}

function kindOf(text: string): DiagnosticKind {
  if (/renderflex overflow|overflowed by/i.test(text)) return 'overflow'
  if (/flutter\.error|exception caught by/i.test(text)) return 'flutter.error'
  if (/exception|was thrown|assertion|state error/i.test(text)) return 'exception'
  return 'error'
}

// Digits, pixel counts, coordinates and timings never separate two reports of the same problem.
const normalize = (text: string): string => text.toLowerCase().replace(/\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').slice(0, 300)

// One Flutter error block spans several lines. The banner line is shared by every exception, so the
// fingerprint combines it with the first line that states the problem.
function fingerprintOf(lines: string[]): string {
  const content = lines.filter((line) => !BANNER.test(line))
  const headline = content.find((line) => !STACK.test(line)) ?? lines[0] ?? ''
  return normalize(headline)
}

export function parseDiagnostics(records: readonly DiagnosticSource[], boundaryId = -Infinity): Diagnostic[] {
  const groups = new Map<string, Diagnostic>()
  let last: Diagnostic | undefined
  for (const record of records) {
    if ((record.id ?? 0) <= boundaryId) continue
    const lines = cleanDiagnosticText(record.message).split(/\r?\n/).map(line => redactLine(line.trim().replace(/^flutter:\s*/i, ''))).filter(Boolean)
    if (!isDiagnosticText(record.message) && record.level !== 'error') {
      if (last && lines.length && lines.every(line => STACK.test(line))) last.stack.push(...lines.slice(0, MAX_STACK - last.stack.length))
      else last = undefined
      continue
    }
    if (!lines.length || lines.every(line => BANNER.test(line))) continue
    const key = fingerprintOf(lines)
    const existing = groups.get(key)
    if (existing) {
      last = existing
      existing.count++
      existing.lastId = record.id ?? existing.lastId
      if (existing.stack.length < MAX_STACK) existing.stack.push(...lines.filter((line) => STACK.test(line)).slice(0, MAX_STACK - existing.stack.length))
      continue
    }
    if (groups.size >= MAX_DIAGNOSTICS) break
    const rest = lines.slice(1)
    const content = lines.filter((line) => !BANNER.test(line))
    const message = content.find((line) => !STACK.test(line)) ?? content[0] ?? lines[0]
    groups.set(key, {
      kind: kindOf(record.message),
      fingerprint: key,
      message: message.slice(0, MAX_MESSAGE),
      stack: rest.filter((line) => STACK.test(line)).slice(0, MAX_STACK),
      context: content.filter((line) => line !== message && !STACK.test(line)).slice(0, MAX_CONTEXT).map((line) => line.slice(0, 200)),
      count: 1,
      firstId: record.id ?? 0,
      lastId: record.id ?? 0
    })
    last = groups.get(key)
  }
  return [...groups.values()].sort((a, b) => a.firstId - b.firstId).slice(0, MAX_DIAGNOSTICS)
}

export const MAX_DIAGNOSTICS_MARKDOWN = 12_000

/** What an agent receives: the problem, where it happened, and nothing else from the logs. */
export function formatDiagnosticsMarkdown(items: readonly Diagnostic[], options: { operation: 'reload' | 'restart' | 'manual' | 'run'; count?: number } = { operation: 'run' }): string {
  if (!items.length) return ''
  const total = options.count ?? items.reduce((sum, item) => sum + item.count, 0)
  const cause = options.operation === 'reload' ? 'after the last hot reload' : options.operation === 'restart' ? 'after the last hot restart' : options.operation === 'manual' ? 'in the running app' : 'since the app started'
  const sections = items.map((item, index) => {
    const lines = [
      `### ${index + 1}. ${item.kind} · ${item.message}${item.count > 1 ? ` (×${item.count})` : ''}`,
      ...(item.context.length ? ['- Context: ' + item.context.join(' | ')] : []),
      ...(item.stack.length ? ['- Stack:', ...item.stack.map((frame) => `  ${frame}`)] : [])
    ]
    return lines.join('\n')
  })
  return `## Flutter errors ${cause}\n\n${total} report${total === 1 ? '' : 's'} in ${items.length} group${items.length === 1 ? '' : 's'}. Fix the cause; these appeared ${cause}.\n\n${sections.join('\n\n')}`.slice(0, MAX_DIAGNOSTICS_MARKDOWN)
}
