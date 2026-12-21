import type { WidgetTreeSnapshot } from '../../contracts/devtools.ts'
import type { DebugSession } from '../../domain/devtools/debug-session.ts'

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
  sync: (deviceId: string | null, sessions: DebugSession[], previous?: DebugSession) => Promise<void>
}

export type DevToolsPorts = {
  workspace: () => Promise<{ id: string; path: string | null; workspaceRoot: string | null; dart: string; flutter: string }>
  currentDevice: () => string | null
  debugSessions: (workspaceId: string) => DebugSession[]
  startTooling: (workspace: { id: string; root: string; workspaceRoot: string | null; dart: string }) => Promise<Tooling>
  openTab: (url: string, options: { split?: string; worktree?: string | null; title?: string }) => Promise<void>
  pageUrl: (base: string, page: string, options?: { vmServiceUri?: string; dtdUri?: string; ide?: boolean }) => string | null
  vm: (name: string) => Promise<string>
  widgetTree: () => Promise<WidgetTreeSnapshot>
  preview: (input: { workspace: { id: string; path: string; workspaceRoot: string | null; flutter: string }; tooling: Tooling }) => Promise<PreviewSession>
  screenshot: () => Promise<string>
  copyUri: (value: string) => Promise<void>
}
