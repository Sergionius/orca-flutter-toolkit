import type { RunLogHistory } from '../../domain/run/logs.ts'
import type { MachineState } from '../../domain/run/machine-state.ts'

export type RunMode = 'debug' | 'profile' | 'release' | string

/** Narrow capability surface shared by application orchestration and agent bridges. */
export type ManagedRun = {
  readonly root: string
  readonly mode: RunMode
  readonly state: MachineState
  readonly progress: string
  readonly error: string
  readonly logs: readonly string[]
  readonly history: RunLogHistory
  readonly title: string
  readonly deviceId: string | null
  readonly device: string | null
  readonly executable?: string
  readonly appId: string | null
  readonly started: boolean
  readonly supportsRestart: boolean
  readonly done: boolean
  readonly links: { readonly vmService?: string; readonly vmServiceSource?: string }
  readonly closed: Promise<void>
  readonly plan?: unknown
  log?(text: string): void
  stop(): Promise<void>
  restart(fullRestart: boolean, reason?: string): Promise<string>
  signal(signal: string): void
}

export type RunKind = {
  title: string
  args: string
  mode: string
}

export type RunWorkspace = {
  id: string
  path: string
  workspaceRoot: string | null
  mode: string
  sdkPath: string
  flutter: string
  dart: string
}

export type RunLaunchPlan = {
  cwd: string
  deviceId?: string | null
  device?: string | null
  mode: string
}

export type RunActionGuard = {
  run: ManagedRun
  isCurrent: () => boolean
}

export type RunService = {
  startRun(kindId?: string): Promise<void>
  launch(workspace: RunWorkspace, kindId: string, reservation: { release(): void; setPhase(phase: 'starting' | 'running'): void }): Promise<void>
  control(action: string, workspaceId?: string | null, guard?: RunActionGuard): Promise<string>
  rerun(): Promise<void>
  reloadForSave(input: { workspaceId: string | null; path: string }): (() => Promise<void>) & { fullRestart?: boolean; owner?: unknown } | null
  active(workspaceId?: string | null): ManagedRun | null
  output(workspaceId?: string | null): ManagedRun | null
  lastKind(workspaceId: string): string | null
  dispose(): void
}
