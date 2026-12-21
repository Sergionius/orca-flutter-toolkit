import type { Device } from '../../domain/devices/devices.ts'
import type { Emulator } from '../../domain/devices/emulators.ts'

export type DeviceWorkspace = { id: string; path: string | null; workspaceRoot?: string | null; flutter: string; dart: string }
export type DeviceContext = {
  workspaceId: string
  isCurrent: () => boolean
}

export type DevicesPorts = {
  workspace: () => Promise<DeviceWorkspace>
  list: (workspace: DeviceWorkspace) => Promise<Device[]>
  emulators: (workspace: DeviceWorkspace) => Promise<Emulator[]>
  remember: (workspaceId: string, device: { id: string; name: string }) => Promise<void>
  selected: (workspaceId: string) => { id: string; name: string } | null | undefined
  launch: (workspace: DeviceWorkspace, id: string) => Promise<string>
}
