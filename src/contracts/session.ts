import type { BuildSnapshot } from './build.ts'
import type { SelectedDevice } from './devices.ts'
import type { TestSnapshot } from './testing.ts'
import type { RunLogHistorySnapshot } from './run-logs.ts'
import type { DiagnosticsSnapshot } from './diagnostics.ts'

export type LogStreamSnapshot = {
  state: 'starting' | 'running' | 'stopping' | 'stopped'
  source: string
  lines: string[]
  dropped: number
  error: string
}

export type SessionRunSnapshot = {
  title: string
  device: string | null
  mode: string
  canReload: boolean
}

export type SessionSnapshot = {
  workspaceId: string | null
  projects: string[]
  projectNames: Record<string, string>
  packageName: string | null
  device: SelectedDevice | null
  configuration: string | null
  build: BuildSnapshot | null
  state: string
  progress: string
  error: string
  canRerun: boolean
  tests: TestSnapshot | null
  logStream: LogStreamSnapshot | null
  logs: string[]
  logHistory: RunLogHistorySnapshot | null
  diagnostics: DiagnosticsSnapshot | null
  session: SessionRunSnapshot | null
}
