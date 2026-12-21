import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { devices, emulators, selected } from '../state/workspace.ts'
import type { AvailableEmulator } from '../../../contracts/devices.ts'

export function createDeviceActions(rpc: PanelClient, getGeneration: () => number, onSnapshot: (snapshot: unknown) => void, refreshProject: () => void, fail: (error: unknown) => void) {
  const refreshDevices = async (): Promise<void> => {
    const request = getGeneration()
    try {
      const { devices: list, ...snapshot } = await rpc.request('flutter.devices', {}, { timeoutMs: 60000 })
      if (request !== getGeneration()) return
      set(devices, list)
      onSnapshot(snapshot)
      refreshProject()
    } catch (error) { if (request === getGeneration()) fail(error) }
  }
  const refreshEmulators = async (): Promise<void> => {
    const request = getGeneration()
    try {
      const { emulators: list } = await rpc.request('flutter.emulators', {}, { timeoutMs: 60000 })
      if (request !== getGeneration()) return
      set(emulators, list as AvailableEmulator[])
      refreshProject()
    } catch (error) { if (request === getGeneration()) fail(error) }
  }
  const launchEmulator = (id: string, refresh: () => void) => async () => {
    const reply = await rpc.request('flutter.launchEmulator', { id })
    const request = getGeneration()
    for (const seconds of [15, 30, 60]) setTimeout(() => { if (request === getGeneration() && read(selected)) refresh() }, seconds * 1000)
    return typeof reply === 'string' ? reply : reply.message
  }
  return { refreshDevices, refreshEmulators, launchEmulator }
}

export type DeviceActions = ReturnType<typeof createDeviceActions>
