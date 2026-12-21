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
  readonly title: string
  readonly deviceId: string | null
  readonly device: string | null
  readonly appId: string | null
  readonly started: boolean
  readonly supportsRestart: boolean
  readonly done: boolean
  readonly links: { readonly vmService?: string }
  readonly closed: Promise<void>
  stop(): Promise<void>
  restart(fullRestart: boolean, reason?: string): Promise<string>
  signal(signal: string): void
}
