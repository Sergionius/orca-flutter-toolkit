import { atom, set } from 'orca'
import type { AvailableDevice, AvailableEmulator } from '../../../contracts/devices.ts'
import type { ProjectSnapshot } from '../../../contracts/quality.ts'

export const packages = atom<string[] | null>(null)
export const projectNames = atom<Record<string, string>>({})
export const activePackage = atom<string | null>(null)
export const devices = atom<AvailableDevice[]>([])
export const emulators = atom<AvailableEmulator[]>([])
export const selected = atom<string | null>(null)
export const project = atom<ProjectSnapshot>({ platforms: [], extensions: [] })
export const configuration = atom<string | null>(null)
export const configs = atom<import('../../../contracts/configuration.ts').LaunchConfiguration[]>([])

let workspaceId: string | null = null
let generation = 0
export const workspace = { get: () => workspaceId, set: (value: string | null) => { workspaceId = value } }
export const requests = { get: () => generation, next: () => ++generation, current: (value: number) => value === generation }

export function resetWorkspaceState(): void {
  set(configuration, null); set(devices, []); set(emulators, []); set(selected, null)
  set(projectNames, {}); set(activePackage, null); set(packages, null); set(project, { platforms: [], extensions: [] })
}
