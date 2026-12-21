import type { WidgetTreeSnapshot } from '../../contracts/devtools.ts'

export type Tooling = {
  workspaceId: string
  root: string
  workspaceRoot: string | null
  baseUrl: string
  dtdUri: string
  open: boolean
  stop: () => void
  sync: (deviceId: string | null, sessions: unknown[]) => Promise<void>
}

export type DevToolsPorts = {
  workspace: () => Promise<{ id: string; path: string | null; workspaceRoot: string | null; dart: string; flutter: string }>
  currentDevice: () => string | null
  debugSessions: (workspaceId: string) => unknown[]
  startTooling: (workspace: { id: string; path: string; workspaceRoot: string | null; dart: string }) => Promise<Tooling>
  addPids: (pids: Array<number | undefined>) => Promise<void>
  openTab: (url: string, options: { split?: string; worktree?: string | null; title?: string }) => Promise<void>
  pageUrl: (base: string, page: string, options?: { vmServiceUri?: string; dtdUri?: string; ide?: boolean }) => string | null
  vm: (name: string) => Promise<string>
  widgetTree: () => Promise<WidgetTreeSnapshot>
  preview: () => Promise<{ url: string; root: string; stop: () => void }>
  screenshot: () => Promise<string>
  copyUri: (value: string) => Promise<void>
}
