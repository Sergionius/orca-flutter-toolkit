import type { BuildSnapshot } from '../../contracts/build.ts'
import type { RunLogHistorySnapshot } from '../../contracts/run-logs.ts'
import type { SelectedDevice } from '../../contracts/devices.ts'
import type { LogStreamSnapshot, SessionRunSnapshot, SessionSnapshot } from '../../contracts/session.ts'
import type { DiagnosticsSnapshot } from '../../contracts/diagnostics.ts'
import type { TestSnapshot } from '../../contracts/testing.ts'
import type { ManagedRun } from '../run/ports.ts'
import type { WorkspaceProjection } from './ports.ts'

export type SnapshotRun = {
  state: string
  progress: string
  error: string
  title: string
  device: string | null
  mode: string
  supportsRestart: boolean
  done: boolean
  logs: string[]
  logHistory: RunLogHistorySnapshot | null
  diagnostics: DiagnosticsSnapshot | null
}

const RUN_OUTPUT_LIMIT = 200

export function projectManagedRun(run: ManagedRun | null): SnapshotRun | null {
  if (!run) return null
  return {
    state: run.state,
    progress: run.progress,
    error: run.error,
    title: run.title,
    device: run.device,
    mode: run.mode,
    supportsRestart: run.supportsRestart !== false,
    done: run.done,
    logs: run.history.latest(RUN_OUTPUT_LIMIT).map(record => record.message),
    logHistory: {
      historyId: run.history.id,
      ...run.history.bounds(),
      records: run.history.latest(5).map((record) => ({ ...record, message: record.message.slice(0, 400) }))
    },
    diagnostics: run.diagnostics?.() ?? null
  }
}

export type SnapshotSources = {
  workspaceId: string | null
  projects: string[]
  projectNames: Record<string, string>
  packageName: string | null
  device: SelectedDevice | null
  configuration: string | null
  run: SnapshotRun | null
  build: BuildSnapshot | null
  tests: TestSnapshot | null
  logStream: LogStreamSnapshot | null
  canRerun: boolean
}

export type ApplicationSnapshotSources = {
  workspace: WorkspaceProjection
  run: ManagedRun | null
  build: BuildSnapshot | null
  tests: TestSnapshot | null
  logStream: LogStreamSnapshot | null
  canRerun: boolean
}

export function projectApplicationSnapshot(sources: ApplicationSnapshotSources): SessionSnapshot {
  return projectSessionSnapshot({
    ...sources.workspace,
    packageName: sources.workspace.packageName ?? null,
    run: projectManagedRun(sources.run),
    build: sources.build,
    tests: sources.tests,
    logStream: sources.logStream,
    canRerun: sources.canRerun
  })
}

export function projectSessionSnapshot(sources: SnapshotSources): SessionSnapshot {
  const active = sources.run && !sources.run.done ? sources.run : null
  const output = sources.run
  return {
    workspaceId: sources.workspaceId,
    projects: [...sources.projects],
    projectNames: { ...sources.projectNames },
    packageName: sources.packageName,
    device: sources.device ? { ...sources.device } : null,
    configuration: sources.configuration,
    build: sources.build,
    state: active?.state ?? 'idle',
    progress: active?.progress ?? '',
    error: output?.error ?? '',
    canRerun: sources.canRerun,
    tests: sources.tests,
    logStream: sources.logStream,
    logs: output?.logs.slice(-RUN_OUTPUT_LIMIT).map(line => line.length > 400 ? `${line.slice(0, 399)}…` : line) ?? [],
    logHistory: output?.logHistory ?? null,
    diagnostics: output?.diagnostics ?? null,
    session: active ? {
      title: active.title,
      device: active.device,
      mode: active.mode,
      canReload: active.supportsRestart
    } : null
  }
}
