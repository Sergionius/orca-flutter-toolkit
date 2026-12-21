import type { Device } from '../../domain/devices/devices.ts'
import type { DeviceWorkspace } from './ports.ts'

export type VerificationPorts = {
  currentWorkspace: () => Promise<DeviceWorkspace>
  selected: (workspaceId: string) => { id: string; name: string } | null | undefined
  list: (workspace: DeviceWorkspace) => Promise<Device[]>
  isEmulator: (device: Device, id: string) => Promise<boolean>
}

export function createDeviceVerification(ports: VerificationPorts) {
  async function verify(workspaceId: string, id: string | undefined) {
    const workspace = await ports.currentWorkspace()
    if (workspace.id !== workspaceId || ports.selected(workspace.id)?.id !== id) {
      throw new Error('Select an emulator in the current workspace first.')
    }
    const live = (await ports.list(workspace)).find((device) => device.id === id)
    if (!live) throw new Error('The selected emulator is no longer connected.')
    const isEmulator = await ports.isEmulator(live, id as string)
    const current = await ports.currentWorkspace()
    if (current.id !== workspace.id || ports.selected(workspace.id)?.id !== id) {
      throw new Error('Workspace or selected emulator changed. Try again.')
    }
    return { ...live, isEmulator }
  }
  return { verify }
}
