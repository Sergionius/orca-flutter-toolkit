import { atom, set } from 'orca'
import type { SdkInfoSnapshot } from '../../../contracts/quality.ts'
import type { AgentIntegrationState } from '../../../contracts/agent.ts'

export const nativeLogs = atom<{ workspaceId: string; id: string; source: string; lines: string[] } | null>(null)
export const logSearch = atom('')
export const sdkInfoData = atom<SdkInfoSnapshot | null>(null)
export const agentIntegration = atom<AgentIntegrationState | null>(null)
export function resetToolsState(): void { set(nativeLogs, null); set(logSearch, ''); set(sdkInfoData, null); set(agentIntegration, null) }
