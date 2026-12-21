import type { BuildHistoryEntry, BuildSnapshot, BuildState } from '../../contracts/build.ts'

export type BuildPlan = {
  file: string
  argv: string[]
  env: Record<string, string>
  preCommand: string | undefined
  preCwd: string
  mode: string
  target: string
  directory: string
  artifactPath: string
  cwd: string
  attach: boolean
  deviceId: string | undefined
}

export type BuildWorkspace = {
  id: string
  path: string | null
  mode: string
  sdkPath: string
}

export type BuildConfiguration = {
  args: string[]
  request?: string | null
  flutterMode?: string | null
  toolArgs?: string[] | null
  program?: string | null
  deviceId?: string | null
  cwd?: string | null
  preCommand?: string | null
  env?: Record<string, string>
}

export type BuildRequest = {
  workspaceId: string
  packageName: string
  target: string
  mode: string
  configuration: string | null
}

export type ActiveBuild = {
  readonly state: BuildState
  snapshot(): BuildSnapshot
  cancel(): void
  readonly finished: Promise<BuildSnapshot>
  start(): void
}

export type BuildPreparationPort = {
  prepare(input: {
    workspace: BuildWorkspace & { path: string }
    configuration: BuildConfiguration
    target: string
    mode: string
  }): BuildPlan
}

export type BuildExecutionPort = {
  start(plan: BuildPlan, notify: () => void): ActiveBuild
}

export type BuildHistoryPort = {
  load(workspaceId: string): Promise<BuildHistoryEntry[]>
  save(workspaceId: string, history: BuildHistoryEntry[]): Promise<void>
}

export type BuildDirectoryPort = {
  open(input: { workspace: BuildWorkspace & { path: string }; entry: BuildHistoryEntry }): Promise<string>
}

export type BuildWorkspacePort = {
  current(): Promise<BuildWorkspace>
  packageName(workspaceId: string): string | null
  configuration(workspaceId: string): string | null
  launchConfiguration(workspace: BuildWorkspace & { path: string }, name: string | null): BuildConfiguration | null
  isCurrent(workspaceId: string): Promise<boolean>
}
