export type RunLogLevel = 'info' | 'warning' | 'error'

export type RunLogRecord = {
  id: number
  timestamp: number
  level: RunLogLevel
  message: string
}

export type RunLogFilter = {
  level?: RunLogLevel
  text?: string
  since?: number
  until?: number
}
