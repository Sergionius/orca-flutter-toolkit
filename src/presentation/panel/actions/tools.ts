import { read, set } from 'orca'
import { nativeLogs, agentIntegration, agentSetup, agentSetupPreview, agentSetupBusy, agentSetupResult } from '../state/tools.ts'
import type { AgentSetupRequest } from '../../../contracts/agent.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createToolsActions(rpc: Rpc, generation: () => number, workspace: () => string | null, selected: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  const scope = () => ({ workspaceId: workspace(), packageName: selected() })
  const loadSetup = (name = 'agent.setup') => void guarded(async () => {
    const request = generation()
    const found = await rpc.request(name, scope())
    if (request === generation() && found.workspaceId === workspace() && (found.packageName === null || selected() === null || found.packageName === selected())) set(agentSetup, found)
    return null
  })
  const setupRequest = (value: AgentSetupRequest): AgentSetupRequest & ReturnType<typeof scope> => ({ ...value, ...scope() })
  return {
    refreshAgentIntegration: () => void guarded(async () => { const found = await rpc.request('agent.integration', scope()); if (found.workspaceId === workspace() && (found.packageName === null || found.packageName === selected())) set(agentIntegration, found); return null }),
    loadAgentSetup: () => loadSetup(),
    prepareAgentSetup: (value: AgentSetupRequest) => void guarded(async () => { const request = generation(); set(agentSetupBusy, true); try { const found = await rpc.request('agent.setup.prepare', setupRequest(value)); if (request === generation() && found.workspaceId === workspace() && (found.packageName === null || selected() === null || found.packageName === selected())) set(agentSetupPreview, found) } finally { set(agentSetupBusy, false) } return null }),
    applyAgentSetup: () => void guarded(async () => { const preview = read(agentSetupPreview); if (!preview) return null; const request = generation(); set(agentSetupBusy, true); try { const result = await rpc.request('agent.setup.apply', { ...scope(), previewId: preview.id }); if (request === generation()) { set(agentSetupResult, result); set(agentSetupPreview, null); loadSetup('agent.setup.check') } } finally { set(agentSetupBusy, false) } return null }),
    checkAgentSetup: () => loadSetup('agent.setup.check'),
    updateAgentSetup: (value: AgentSetupRequest) => void guarded(async () => { set(agentSetupBusy, true); try { const result = await rpc.request('agent.setup.update', setupRequest(value)); set(agentSetupResult, result); loadSetup('agent.setup.check') } finally { set(agentSetupBusy, false) } return null }),
    removeAgentSetup: (value: AgentSetupRequest) => void guarded(async () => { set(agentSetupBusy, true); try { const result = await rpc.request('agent.setup.remove', setupRequest(value)); set(agentSetupResult, result); loadSetup('agent.setup.check') } finally { set(agentSetupBusy, false) } return null }),
    startStream: () => void guarded(async () => { const id = selected(); if (!id) return null; const reply = await rpc.request('flutter.startLogStream', { workspaceId: workspace(), id }, { timeoutMs: 60000 }); return typeof reply === 'string' ? reply : reply.message }),
    stopStream: () => void guarded(async () => { const reply = await rpc.request('flutter.stopLogStream', { workspaceId: workspace() }, { timeoutMs: 30000 }); return typeof reply === 'string' ? reply : reply.message }),
    readLogs: () => void guarded(async () => { const request = generation(); const id = selected(); const found = await rpc.request('flutter.deviceLogs', { workspaceId: workspace(), id: id ?? '' }, { timeoutMs: 20000 }); if (request === generation() && found.workspaceId === workspace() && found.id === selected()) set(nativeLogs, found); return null }),
    clearLogs: () => set(nativeLogs, null)
  }
}
