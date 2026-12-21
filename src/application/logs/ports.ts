import type { DeviceLike, NativeLogPlan } from '../../domain/devices/logs.ts'
import type { LogStreamSnapshot } from '../../contracts/session.ts'

export type LogStreamHandle = {
  state: string
  child?: { pid?: number } | null
  start(): void
  stop(): void
  snapshot(): LogStreamSnapshot
}

export type LogsPorts = {
  currentWorkspace: () => Promise<{ id: string }>
  verifyDevice: (workspaceId: string, id: string | undefined) => Promise<DeviceLike & { id: string }>
  execute: (file: string, args: string[], options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number }) => Promise<{ stdout: string }>
  createStream: (plan: NativeLogPlan, workspaceId: string, onChange: () => void) => LogStreamHandle
  addPid: (pid: number | undefined) => Promise<void>
  onChange: () => void
}
