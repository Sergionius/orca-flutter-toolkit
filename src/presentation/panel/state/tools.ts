import { atom, set } from 'orca'
import type { SdkInfoSnapshot } from '../../../contracts/quality.ts'
import type { AgentIntegrationState, AgentSetupOperationResult, AgentSetupPreview, AgentSetupState } from '../../../contracts/agent.ts'

export const nativeLogs = atom<{ workspaceId: string; id: string; source: string; lines: string[] } | null>(null)
export const logSearch = atom('')
export const sdkInfoData = atom<SdkInfoSnapshot | null>(null)
export const agentIntegration = atom<AgentIntegrationState | null>(null)
export const agentSetup = atom<AgentSetupState | null>(null)
export const agentSetupPreview = atom<AgentSetupPreview | null>(null)
export const agentSetupBusy = atom(false)
export const agentSetupResult = atom<AgentSetupOperationResult | null>(null)
export const agentSetupCli = atom(true)
export const agentSetupAgents = atom(true)
export const agentSetupClaude = atom(true)
export function resetToolsState(): void { set(nativeLogs, null); set(logSearch, ''); set(sdkInfoData, null); set(agentIntegration, null); set(agentSetup, null); set(agentSetupPreview, null); set(agentSetupBusy, false); set(agentSetupResult, null); set(agentSetupCli, true); set(agentSetupAgents, true); set(agentSetupClaude, true) }
