import { atom, set } from 'orca'
import type { AvailableDevice, AvailableEmulator } from '../../../contracts/devices.ts'
import type { ProjectSnapshot } from '../../../contracts/quality.ts'
import type { SessionSnapshot } from '../../../contracts/session.ts'

export const packages = atom<string[] | null>(null)
export const projectNames = atom<Record<string, string>>({})
export const activePackage = atom<string | null>(null)
export const devices = atom<AvailableDevice[]>([])
export const emulators = atom<AvailableEmulator[]>([])
export const selected = atom<string | null>(null)
export const project = atom<ProjectSnapshot>({ platforms: [], extensions: [] })
export const configuration = atom<string | null>(null)
export const configs = atom<import('../../../contracts/configuration.ts').LaunchConfiguration[]>([])
export const loadingDevices = atom(false)
export const loadingEmulators = atom(false)

// Reentrant guards: overlapping refreshes (stale or fresh) keep the flag up
// until the last request of its kind settles.
const inFlight = { devices: 0, emulators: 0 }
export function beginDeviceLoad(kind: 'devices' | 'emulators'): void {
  inFlight[kind]++
  set(kind === 'devices' ? loadingDevices : loadingEmulators, true)
}
export function endDeviceLoad(kind: 'devices' | 'emulators'): void {
  if (inFlight[kind] > 0 && --inFlight[kind] === 0) set(kind === 'devices' ? loadingDevices : loadingEmulators, false)
}

let workspaceId: string | null = null
let generation = 0
export const workspace = { get: () => workspaceId, set: (value: string | null) => { workspaceId = value } }
export const requests = { get: () => generation, next: () => ++generation, current: (value: number) => value === generation }

export function applyWorkspaceSnapshot(snapshot: SessionSnapshot, currentId = workspaceId, deviceList?: AvailableDevice[]): boolean {
  if (snapshot.workspaceId !== currentId) return false
  if (deviceList) set(devices, deviceList)
  set(packages, snapshot.projects)
  set(projectNames, snapshot.projectNames ?? {})
  set(activePackage, snapshot.packageName)
  set(selected, snapshot.device?.id ?? null)
  set(configuration, snapshot.configuration ?? null)
  return true
}

export function resetWorkspaceState(): void {
  set(configuration, null); set(configs, []); set(devices, []); set(emulators, []); set(selected, null)
  set(projectNames, {}); set(activePackage, null); set(packages, null); set(project, { platforms: [], extensions: [] })
  inFlight.devices = 0; inFlight.emulators = 0
  set(loadingDevices, false); set(loadingEmulators, false)
}
