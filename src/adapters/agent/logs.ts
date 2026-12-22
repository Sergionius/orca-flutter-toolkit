import type { AgentLogReadRequest, AgentLogReadResponse, RunLogLevel, RunLogRecord } from '../../contracts/run-logs.ts'
import { requestAgent } from './client.ts'

export type LogsOptions = {
  project: string
  json: boolean
  tail?: number
  level?: RunLogLevel
  since?: number
  follow: boolean
}

export type LogsReadResult = AgentLogReadResponse & { ok: true }

const PAGE_SIZE = 100
const FOLLOW_INTERVAL = 500

export function parseSince(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value)
  if (!match || Number(match[1]) < 1) throw new Error('--since must be a positive integer followed by s, m, h, or d.')
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2] as 's' | 'm' | 'h' | 'd']
  const seconds = Number(match[1]) * unit
  if (!Number.isSafeInteger(seconds)) throw new Error('--since interval is too large.')
  return seconds
}

export function parseLogsArguments(values: readonly string[], cwd: string): LogsOptions {
  const options: LogsOptions = { project: cwd, json: false, follow: false }
  const seen = new Set<string>()
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (!value.startsWith('--')) throw new Error(`Unexpected logs argument: ${value}`)
    if (value === '--json' || value === '--follow') {
      if (seen.has(value)) throw new Error(`Duplicate flag: ${value}`)
      seen.add(value)
      if (value === '--json') options.json = true
      else options.follow = true
      continue
    }
    const name = value.split('=', 1)[0]
    if (!['--project', '--tail', '--level', '--since'].includes(name)) throw new Error(`Unknown logs flag: ${value}`)
    if (seen.has(name)) throw new Error(`Duplicate flag: ${name}`)
    seen.add(name)
    const inline = value.includes('=') ? value.slice(name.length + 1) : undefined
    const argument = inline ?? values[++index]
    if (!argument || argument.startsWith('--')) throw new Error(`Missing value for ${name}.`)
    if (name === '--project') options.project = argument
    if (name === '--tail') {
      if (!/^\d+$/.test(argument)) throw new Error('--tail must be an integer from 1 to 2000.')
      const tail = Number(argument)
      if (!Number.isSafeInteger(tail) || tail < 1 || tail > 2000) throw new Error('--tail must be an integer from 1 to 2000.')
      options.tail = tail
    }
    if (name === '--level') {
      if (!['info', 'warning', 'error'].includes(argument)) throw new Error('--level must be info, warning, or error.')
      options.level = argument as RunLogLevel
    }
    if (name === '--since') options.since = parseSince(argument)
  }
  return options
}

function request(options: LogsOptions, request: AgentLogReadRequest): Promise<unknown> {
  return requestAgent(options.project, request)
}

function asResponse(value: unknown): LogsReadResult {
  if (!value || typeof value !== 'object' || (value as { ok?: unknown }).ok !== true) {
    throw Object.assign(new Error((value as { error?: string })?.error ?? 'Flutter session ended.'), { code: (value as { code?: string })?.code })
  }
  return value as LogsReadResult
}

function filterRequest(options: LogsOptions, extra: Pick<AgentLogReadRequest, 'cursor' | 'untilId'> = {}): AgentLogReadRequest {
  return { version: 1, operation: 'read_logs', limit: PAGE_SIZE, level: options.level, since: options.since, ...extra }
}

export async function readAllLogs(options: LogsOptions): Promise<LogsReadResult> {
  const first = asResponse(await request(options, filterRequest(options, { cursor: 0 })))
  const records: RunLogRecord[] = [...first.records]
  let response = first
  while (response.hasMore) {
    response = asResponse(await request(options, filterRequest(options, { cursor: response.cursor, untilId: first.snapshotLastId ?? undefined })))
    records.push(...response.records)
  }
  const tail = options.tail == null ? records : records.slice(-options.tail)
  return { ...response, records: tail, cursor: first.snapshotLastId ?? response.cursor }
}

export function formatRecord(record: RunLogRecord): string {
  const time = new Date(record.timestamp).toLocaleTimeString()
  return `${time} [${record.level}] ${record.message}`
}

export type FollowEvent =
  | { type: 'data'; record: RunLogRecord }
  | { type: 'skip'; historyId: string; fromId: number; toId: number }
  | { type: 'done'; reason: string }

const sleep = (milliseconds: number, signal?: AbortSignal) => new Promise<boolean>((resolve) => {
  if (signal?.aborted) { resolve(false); return }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(true) }, milliseconds)
  const abort = () => { clearTimeout(timer); resolve(false) }
  signal?.addEventListener('abort', abort, { once: true })
})

export async function followLogs(options: LogsOptions, emit: (event: FollowEvent) => Promise<boolean> | boolean, signal?: AbortSignal): Promise<{ reason: string }> {
  let current: LogsReadResult
  try {
    current = await readAllLogs({ ...options, follow: false, tail: options.tail ?? (options.since == null ? 60 : undefined) })
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Flutter session ended.'
    await emit({ type: 'done', reason })
    return { reason }
  }
  let cursor = current.snapshotLastId ?? current.cursor
  let historyId = current.historyId
  let clearRevision = current.clearRevision
  for (const record of current.records) if (!await emit({ type: 'data', record })) return { reason: 'output closed' }
  while (true) {
    if (!await sleep(FOLLOW_INTERVAL, signal)) {
      const reason = 'Observation interrupted.'
      await emit({ type: 'done', reason })
      return { reason }
    }
    let response: LogsReadResult
    try {
      response = asResponse(await request(options, filterRequest(options, { cursor })))
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Flutter session ended.'
      await emit({ type: 'done', reason })
      return { reason }
    }
    if (response.historyId !== historyId) {
      const reason = 'Flutter session changed; observation stopped.'
      await emit({ type: 'done', reason })
      return { reason }
    }
    if (response.clearRevision !== clearRevision) clearRevision = response.clearRevision
    if (response.firstId != null && response.firstId > cursor + 1) {
      if (!await emit({ type: 'skip', historyId, fromId: cursor + 1, toId: response.firstId - 1 })) return { reason: 'output closed' }
      cursor = response.firstId - 1
    }
    for (const record of response.records) {
      if (!await emit({ type: 'data', record })) return { reason: 'output closed' }
    }
    cursor = response.cursor
  }
}

export { FOLLOW_INTERVAL }
