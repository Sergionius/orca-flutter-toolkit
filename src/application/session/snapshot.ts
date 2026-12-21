import type { BuildSnapshot } from '../../contracts/build.ts'
import type { SelectedDevice } from '../../contracts/devices.ts'
import type { LogStreamSnapshot, SessionRunSnapshot, SessionSnapshot } from '../../contracts/session.ts'
import type { TestSnapshot } from '../../contracts/testing.ts'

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
    logs: output?.logs.slice(-25).map((line) => line.slice(0, 400)) ?? [],
    session: active ? {
      title: active.title,
      device: active.device,
      mode: active.mode,
      canReload: active.supportsRestart
    } : null
  }
}
