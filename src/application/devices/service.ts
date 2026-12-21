import { selectNextDevice } from '../../domain/devices/devices.ts'
import type { DevicesPorts } from './ports.ts'

export function createDevicesService(ports: DevicesPorts) {
  async function devices() {
    const workspace = await ports.workspace()
    return ports.list(workspace)
  }
  async function selectDevice(id: string, expectedWorkspaceId?: string) {
    const workspace = await ports.workspace()
    if (expectedWorkspaceId && expectedWorkspaceId !== workspace.id) throw new Error('Workspace changed. Select the device again.')
    const found = (await ports.list(workspace)).find((device) => device.id === id)
    if (!found) throw new Error(`Device not found: ${id}`)
    await ports.remember(workspace.id, { id: found.id, name: found.name })
    return `Device: ${found.name}`
  }
  async function nextDevice() {
    const workspace = await ports.workspace()
    const next = selectNextDevice(await ports.list(workspace), ports.selected(workspace.id)?.id)
    await ports.remember(workspace.id, { id: next.id, name: next.name })
    return `Device: ${next.name}`
  }
  async function emulators() {
    return ports.emulators(await ports.workspace())
  }
  async function launchEmulator(id: string) {
    if (!/^[A-Za-z0-9._:-]+$/.test(id)) throw new Error(`Invalid emulator id: ${id}`)
    return ports.launch(await ports.workspace(), id)
  }
  return { devices, selectDevice, nextDevice, emulators, launchEmulator }
}
