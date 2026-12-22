export type RunLogLevel = 'info' | 'warning' | 'error'
export type RunLogRecord = { id: number; timestamp: number; level: RunLogLevel; message: string }
export type RunLogFilter = { level?: RunLogLevel; text?: string; since?: number; until?: number }
export type RunLogHistory = {
  readonly id: string
  readonly records: readonly RunLogRecord[]
  readonly logs: readonly string[]
  readonly evicted: number
  readonly clearRevision: number
  add(message: string, level?: RunLogLevel, timestamp?: number): RunLogRecord | null
  after(id: number): readonly RunLogRecord[]
  latest(limit: number): readonly RunLogRecord[]
  bounds(): { firstId: number | null; lastId: number | null; count: number; evicted: number; clearRevision: number }
  page(options: { limit: number; beforeId?: number; afterId?: number; filter?: RunLogFilter }): { records: RunLogRecord[]; firstId: number | null; lastId: number | null; hasPrevious: boolean; hasNext: boolean; matchingCount: number }
  clear(): void
}

export const MAX_RUN_LOG_RECORDS = 2_000
export const MAX_RUN_LOG_BYTES = 2 * 1024 * 1024
export const MAX_RUN_LOG_MESSAGE_BYTES = 64 * 1024
export const MAX_RUN_LOG_PAGE_BYTES = 256 * 1024
const truncationMark = '… [truncated]'
let generatedHistory = 0

const utf8Size = (value: string) => new TextEncoder().encode(value).byteLength

export function truncateRunLogMessage(value: string, maximumBytes = MAX_RUN_LOG_MESSAGE_BYTES): string {
  if (utf8Size(value) <= maximumBytes) return value
  const markBytes = utf8Size(truncationMark)
  const budget = Math.max(0, maximumBytes - markBytes)
  let result = ''
  let size = 0
  for (const character of value) {
    const next = utf8Size(character)
    if (size + next > budget) break
    result += character
    size += next
  }
  return result + truncationMark
}

export function classifyRunLog(message: string, explicitError = false): RunLogLevel {
  if (explicitError) return 'error'
  if (/^(?:warning|warn)\s*:/i.test(message) || /^\s*⚠/.test(message)) return 'warning'
  if (/^(?:error|exception|fatal)\s*:/i.test(message) || /^unhandled\s+exception\b/i.test(message)) return 'error'
  return 'info'
}

export function filterRunLogs(records: readonly RunLogRecord[], filter: RunLogFilter = {}): RunLogRecord[] {
  const text = filter.text?.toLocaleLowerCase()
  return records.filter((record) => (
    (!filter.level || record.level === filter.level) &&
    (filter.since == null || record.timestamp >= filter.since) &&
    (filter.until == null || record.timestamp <= filter.until) &&
    (!text || record.message.toLocaleLowerCase().includes(text))
  ))
}

export function createRunLogHistory(historyId = `run-${Date.now().toString(36)}-${(++generatedHistory).toString(36)}`): RunLogHistory {
  let nextId = 1
  let evicted = 0
  let records: RunLogRecord[] = []
  let bytes = 0
  let clearRevision = 0

  const trim = () => {
    while (records.length > MAX_RUN_LOG_RECORDS || bytes > MAX_RUN_LOG_BYTES) {
      const removed = records.shift()
      if (!removed) break
      bytes -= utf8Size(removed.message)
      evicted++
    }
  }

  const history: RunLogHistory = {
    id: historyId,
    get records() { return records },
    get logs() { return records.map((record) => record.message) },
    get evicted() { return evicted },
    get clearRevision() { return clearRevision },
    add(message, level = classifyRunLog(message), timestamp = Date.now()) {
      const normalized = truncateRunLogMessage(message)
      const record = { id: nextId++, timestamp, level, message: normalized }
      records.push(record)
      bytes += utf8Size(normalized)
      trim()
      return record
    },
    after(id) { return records.filter((record) => record.id > id) },
    latest(limit) { return records.slice(-Math.max(0, Math.floor(limit))) },
    bounds() {
      return { firstId: records[0]?.id ?? null, lastId: records.at(-1)?.id ?? null, count: records.length, evicted, clearRevision }
    },
    page({ limit, beforeId, afterId, filter = {} }) {
      const matching = filterRunLogs(records, filter)
      const scoped = afterId == null
        ? beforeId == null ? matching : matching.filter((record) => record.id < beforeId)
        : matching.filter((record) => record.id > afterId)
      const candidates = afterId == null ? scoped.slice(-limit) : scoped.slice(0, limit)
      const recordsPage: RunLogRecord[] = []
      let pageBytes = 0
      for (const record of (afterId == null ? [...candidates].reverse() : candidates)) {
        const size = utf8Size(record.message)
        if (recordsPage.length && pageBytes + size > MAX_RUN_LOG_PAGE_BYTES) break
        recordsPage[afterId == null ? 'unshift' : 'push'](record)
        pageBytes += size
      }
      return {
        records: recordsPage,
        firstId: recordsPage[0]?.id ?? null,
        lastId: recordsPage.at(-1)?.id ?? null,
        hasPrevious: beforeId == null ? scoped.length > recordsPage.length : matching.some((record) => record.id < (recordsPage[0]?.id ?? beforeId)),
        hasNext: afterId == null ? matching.some((record) => record.id > (recordsPage.at(-1)?.id ?? 0)) : scoped.length > recordsPage.length,
        matchingCount: matching.length
      }
    },
    clear() { records = []; bytes = 0; clearRevision++ }
  }
  return history
}
