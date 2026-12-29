import type { WidgetTreeSnapshot } from '../../contracts/devtools.ts'
import type { DebugSession } from '../../domain/devtools/debug-session.ts'
import type { MachineState } from '../../domain/run/machine-state.ts'

export type EditorPorts = {
  devices: (workspaceId: string, isCurrent: () => boolean) => Promise<Array<{ id: string; name: string; platform?: string; platformType?: string }>>
  selectedDevice: (workspaceId: string) => string | undefined
  debugSessions: (workspaceId: string) => DebugSession[]
  selectDevice: (deviceId: string, workspaceId: string, isCurrent: () => boolean) => Promise<void>
  enablePlatform: (platformType: string, workspaceId: string, isCurrent: () => boolean) => Promise<void>
  hotReload: (workspaceId: string, isCurrent: () => boolean) => Promise<void>
  hotRestart: (workspaceId: string, isCurrent: () => boolean) => Promise<void>
  navigateToCode: (file: string, workspaceId: string, relativePath: string) => Promise<void>
  openDevToolsPage: (params: unknown, workspaceId: string, isCurrent: () => boolean) => Promise<void>
  files: {
    directories: (root: string) => string[]
    hasPubspec: (root: string) => boolean
    fromFileUri: (uri: string) => string
  }
}

export type StartCancellation = {
  cancelled: boolean
  cancel: () => void
  onCancel: (listener: () => void) => () => void
}

export type ToolingClient = {
  readonly open: boolean
  postEvent: (kind: string, data?: Record<string, unknown>) => void
  registerVmService?: (uri: string, name: string) => Promise<unknown>
  unregisterVmService?: (uri: string) => Promise<unknown>
}

export type PreviewSession = {
  url: string
  root: string
  readonly running: boolean
  stop: () => void
}

export type Tooling = {
  workspaceId: string
  root: string
  workspaceRoot: string | null
  baseUrl: string
  dtdUri: string
  client: ToolingClient
  stop: () => void
  sync: (deviceId: string | null, sessions: DebugSession[], previous?: DebugSession, isCurrent?: () => boolean) => Promise<void>
}

export type DevToolsRun = {
  readonly root: string
  readonly mode: string
  readonly state: MachineState
  readonly deviceId: string | null
  readonly links: { readonly vmService?: string; readonly vmServiceSource?: string }
  readonly executable?: string
  readonly runId?: string
  readonly historyId?: string
  readonly done?: boolean
  readonly closed?: Promise<void>
  readonly log?: (text: string) => void
}

// Run objects are rebuilt on every state read (see composition), so identity is
// compared by stable ids, falling back to reference equality for legacy id-less runs.
// Matching paths, devices or workspaces alone never make two runs the same.
export const sameRun = (left: DevToolsRun | null, right: DevToolsRun | null): boolean => Boolean(
  left && right && (left === right || (left.runId && right.runId ? left.runId === right.runId : left.historyId && right.historyId ? left.historyId === right.historyId : false))
)

export type DevToolsPorts = {
  workspace: () => Promise<{ id: string; path: string | null; workspaceRoot: string | null; dart: string; flutter: string }>
  currentDevice: () => string | null
  currentRun: (workspaceId: string) => DevToolsRun | null
  debugSessions: (workspaceId: string) => DebugSession[]
  startTooling: (workspace: { id: string; root: string; workspaceRoot: string | null; dart: string }, cancellation: StartCancellation) => Promise<Tooling>
  openTab: (url: string, options: { split?: string; worktree?: string | null; title?: string }) => Promise<void>
  pageUrl: (base: string, page: string, options?: { vmServiceUri?: string; dtdUri?: string; ide?: boolean }) => string | null
  vm: {
    callExtension: (uri: string, method: string, params?: Record<string, unknown>) => Promise<unknown>
    toggle: (uri: string, name: string) => Promise<string>
    cancelInspect: (uri: string) => Promise<unknown>
  }
  widgetPicker?: (onSelected: (widget: import('../../contracts/devtools.ts').SelectedWidget) => void, onError?: (error: Error) => void) => {
    start: (uri: string) => Promise<void>
    cancel: () => Promise<void>
  }
  packageName?: () => string | null
  relativePath?: (root: string, file: string) => string
  onWidgetPickerChange?: (snapshot: import('../../contracts/devtools.ts').WidgetPickerSnapshot) => void
  widgetTree: (uri: string) => Promise<WidgetTreeSnapshot>
  isInside: (root: string, file: string) => boolean
  preview: (input: { workspace: { id: string; path: string; workspaceRoot: string | null; flutter: string }; tooling: Tooling; cancellation: StartCancellation }) => Promise<PreviewSession>
  screenshot: (file: string, root: string, deviceId: string) => Promise<string>
  copyUri: (value: string) => Promise<void>
}
