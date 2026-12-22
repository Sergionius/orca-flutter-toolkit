import { atom, set } from 'orca'

export type PubPackage = { name: string; dev: boolean; current: string | null; upgradable: string | null; latest: string | null; update: string; discontinued: boolean; replacedBy: string | null; retracted: boolean; advisory: boolean }
export type Localizations = { workspaceId: string; packageName: string; template: string | null; notice: string | null; locales: { file: string; locale: string; total: number; missing: string[]; error?: string }[] }

export const pub = atom<{ workspaceId: string | null; packages: PubPackage[] } | null>(null)
export const pubLoading = atom(false)
export const pubSelected = atom<string | null>(null)
export const pubAddName = atom('')
export const pubAddDev = atom(false)
export const localizations = atom<Localizations | null>(null)
export function resetPackageState(): void {
  set(pub, null); set(pubLoading, false); set(pubSelected, null); set(pubAddName, ''); set(pubAddDev, false); set(localizations, null)
}
