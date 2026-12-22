export type RunLogLevel = 'info' | 'warning' | 'error'

export type RunLogRecord = {
  id: number
  timestamp: number
  level: RunLogLevel
  message: string
}

export type RunLogHistorySnapshot = {
  historyId: string
  firstId: number | null
  lastId: number | null
  count: number
  evicted: number
  clearRevision: number
  records: RunLogRecord[]
}

export type RunLogPageInput = {
  workspaceId: string
  packageName: string | null
  runId: string
  limit?: number
  beforeId?: number
  afterId?: number
  filter?: RunLogFilter
}

export type RunLogPage = RunLogHistorySnapshot & {
  records: RunLogRecord[]
  pageFirstId: number | null
  pageLastId: number | null
  hasPrevious: boolean
  hasNext: boolean
  matchingCount: number
}

export type RunLogClearInput = { workspaceId: string; packageName: string | null; runId: string }
export type RunLogCopyInput = RunLogClearInput & { fromId: number; toId: number; filter?: RunLogFilter }

export type RunLogFilter = {
  level?: RunLogLevel
  text?: string
  since?: number
  until?: number
}

export type AgentLogReadRequest = {
  version: 1
  operation: 'read_logs'
  limit?: number
  cursor?: number
  untilId?: number
  level?: RunLogLevel
  since?: number
  until?: number
  text?: string
}

export type AgentLogReadResponse = {
  historyId: string
  firstId: number | null
  lastId: number | null
  cursor: number
  snapshotLastId: number | null
  evicted: number
  clearRevision: number
  records: RunLogRecord[]
  hasMore: boolean
}
