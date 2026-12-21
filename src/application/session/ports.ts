import type { SelectedDevice } from '../../contracts/devices.ts'

export type WorkspaceContext = {
  id: string
  path: string | null
  mode: string
  sdkPath: string
  flutter: string
  dart: string
}

export type PreferencesValue = {
  packageName: string | null
  device: SelectedDevice | null
  configuration: string | null
}

export type ProjectDiscovery = (root: string) => Promise<{ found: string[]; names: Record<string, string> }>

export type WorkspaceHost = {
  context(): Promise<{ workspaceId?: string | null } | null>
  list(): Promise<{ id: string; hostId?: string | null; path?: string | null }[]>
  contextFor(id: string): Promise<WorkspaceContext>
}

export type PreferencesStore = {
  load(): Promise<Record<string, unknown> | null | undefined>
  save(value: Record<string, PreferencesValue>): Promise<void>
}

export type WorkspaceProjection = {
  workspaceId: string | null
  projects: string[]
  projectNames: Record<string, string>
  packageName: string | undefined
  device: SelectedDevice | null
  configuration: string | null
}

export type WorkspaceContextChange = {
  workspaceId: string | null
  packageName: string | undefined
  focusGeneration: number
  contextGeneration: number
}

export type WorkspaceManager = {
  readonly id: string | null
  readonly projects: string[]
  readonly projectNames: Record<string, string>
  snapshotState(): WorkspaceProjection
  init(): Promise<void>
  focus(id: string | null, force?: boolean): void
  context(rescan?: boolean): Promise<void>
  focusedWorkspace(): Promise<WorkspaceContext & { workspaceRoot: string | null }>
  packageName(): string | undefined
  preference(id?: string | null): PreferencesValue | undefined
  remember(id: string, patch: Partial<PreferencesValue>): Promise<void>
  selectPackage(name: string, id: string, busy: () => boolean): Promise<void>
}
