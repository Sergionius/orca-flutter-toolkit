import type { Diagnostic } from '../../domain/run/diagnostics.ts'
import type { NetworkRecord } from '../../domain/devtools/network.ts'

type Reply = Record<string, unknown>

const text = (value: unknown): string => typeof value === 'string' ? value : ''

/** Plain-text output of the observation commands; `--json` prints the reply itself. */
export function formatObservation(action: string, result: Reply): string {
  if (action === 'screenshot') {
    const artifact = result.artifact as { path?: unknown } | undefined
    const lines = [text(artifact?.path)]
    if (text(result.note)) lines.push(text(result.note))
    return lines.filter(Boolean).join('\n')
  }
  if (action === 'errors' || action === 'verify') {
    const lines = [`status: ${text(result.status)}${result.errorsHidden === true ? ' (texts hidden by the agentErrorDetection setting)' : ''}`]
    if (text(result.reason)) lines.push(text(result.reason))
    const image = result.artifact as {path?:string} | undefined
    if (image?.path) lines.push(image.path)
    if (typeof result.observed === 'number') lines.push(`log records since ${text(result.since)}: ${result.observed}`)
    for (const item of (result.errors as Diagnostic[] | undefined) ?? []) {
      lines.push(`${item.kind} · ${item.message}${item.count > 1 ? ` (×${item.count})` : ''}`)
      for (const frame of item.stack.slice(0, 3)) lines.push(`    ${frame}`)
    }
    return lines.join('\n')
  }
  if (action === 'network') {
    const lines = [`status: ${text(result.status)}`]
    if (text(result.reason)) lines.push(text(result.reason))
    if (text(result.note)) lines.push(text(result.note))
    for (const record of (result.records as NetworkRecord[] | undefined) ?? []) {
      const shape = record.response.kind === 'json' ? ` json:${JSON.stringify(record.response.shape)}` : record.response.kind === 'empty' ? '' : ` ${record.response.kind}`
      lines.push(`${record.method} ${record.status ?? '…'} ${record.durationMs == null ? '' : `${record.durationMs}ms `}${record.host}${record.path}${record.error ? ` ! ${record.error}` : ''}${shape}`)
    }
    return lines.join('\n')
  }
  return ''
}
