import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { devices, emulators, selected, workspace, beginDeviceLoad, endDeviceLoad } from '../state/workspace.ts'
import { avdImage, avdImages, avdName, gpsPreset } from '../state/device.ts'
import type { AvailableEmulator } from '../../../contracts/devices.ts'

type DeviceActionsOptions = {
  generation: () => number
  onSnapshot: (snapshot: unknown, deviceList?: unknown[]) => void
  refreshProject: () => void
  fail: (error: unknown) => void
  guarded: (work: () => Promise<string | void | null>) => Promise<void>
}

export function createDeviceActions(rpc: PanelClient, options: DeviceActionsOptions) {
  const refreshDevices = async (): Promise<void> => {
    const request = options.generation()
    beginDeviceLoad('devices')
    try {
      const { devices: list, ...snapshot } = await rpc.request('flutter.devices', {}, { timeoutMs: 60000 })
      if (request !== options.generation()) return
      set(devices, list); options.onSnapshot(snapshot, list); options.refreshProject()
    } catch (error) { if (request === options.generation()) options.fail(error) } finally { endDeviceLoad('devices') }
  }
  const refreshEmulators = async (): Promise<void> => {
    const request = options.generation()
    beginDeviceLoad('emulators')
    try {
      const { emulators: list } = await rpc.request('flutter.emulators', {}, { timeoutMs: 60000 })
      if (request !== options.generation()) return
      set(emulators, list as AvailableEmulator[]); options.refreshProject()
    } catch (error) { if (request === options.generation()) options.fail(error) } finally { endDeviceLoad('emulators') }
  }
  const launchEmulator = (id: string) => options.guarded(async () => {
    const reply = await rpc.request('flutter.launchEmulator', { id })
    const request = options.generation()
    for (const seconds of [15, 30, 60]) setTimeout(() => {
      if (request === options.generation() && read(selected)) void refreshDevices()
    }, seconds * 1000)
    return typeof reply === 'string' ? reply : reply.message
  })
  const loadImages = () => options.guarded(async () => {
    const found = await rpc.request('flutter.androidImages', {}, { timeoutMs: 30000 })
    set(avdImages, found.images)
    if (!found.images.some((image: { id: string }) => image.id === read(avdImage))) set(avdImage, found.images[0]?.id ?? '')
    return null
  })
  const prepareAvd = () => options.guarded(async () => {
    const reply = await rpc.request('flutter.prepareAvd', { workspaceId: workspace.get(), name: read(avdName), image: read(avdImage) })
    return typeof reply === 'string' ? reply : reply.message
  })
  const setGps = () => options.guarded(async () => {
    const id = read(selected); const preset = read(gpsPreset)
    if (id && preset) { await rpc.request('flutter.setGps', { workspaceId: workspace.get(), id, preset }); set(gpsPreset, null) }
    return null
  })
  return { refreshDevices, refreshEmulators, launchEmulator, loadImages, prepareAvd, setGps }
}

export type DeviceActions = ReturnType<typeof createDeviceActions>
