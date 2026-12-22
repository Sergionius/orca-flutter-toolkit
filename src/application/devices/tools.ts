import { locationPlan } from '../../domain/devices/tools.ts'
import type { DeviceLike } from '../../domain/devices/logs.ts'

export type VerifiedDevice = DeviceLike & { id: string }
export type DeviceToolsPorts = {
  currentWorkspace: () => Promise<{ id: string }>
  verifyDevice: (workspaceId: string, id: string | undefined) => Promise<VerifiedDevice>
  execute: (file: string, args: string[], options?: { timeout?: number; windowsHide?: boolean }) => Promise<unknown>
}

export function createDeviceToolsService(ports: DeviceToolsPorts) {
  return {
    async setGps(input: { workspaceId?: string; id?: string; preset?: string } = {}) {
      const workspace = await ports.currentWorkspace()
      if (workspace.id !== input.workspaceId) throw new Error('Workspace changed. Try again.')
      const device = await ports.verifyDevice(workspace.id, input.id)
      const plan = locationPlan(device, input.preset)
      await ports.execute(plan.file, plan.args, { timeout: 10_000, windowsHide: true })
      return 'GPS location set on the selected emulator.'
    }
  }
}
