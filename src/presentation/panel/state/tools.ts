import { atom, set } from 'orca'
import type { SdkInfoSnapshot } from '../../../contracts/quality.ts'

export const nativeLogs = atom<{ workspaceId: string; id: string; source: string; lines: string[] } | null>(null)
export const logSearch = atom('')
export const sdkInfoData = atom<SdkInfoSnapshot | null>(null)
export function resetToolsState(): void { set(nativeLogs, null); set(logSearch, ''); set(sdkInfoData, null) }
