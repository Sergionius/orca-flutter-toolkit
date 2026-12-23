import { set } from 'orca'
import { nativeLogs, agentIntegration } from '../state/tools.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createToolsActions(rpc: Rpc, generation: () => number, workspace: () => string | null, selected: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  return {
    refreshAgentIntegration: () => void guarded(async () => { const found = await rpc.request('agent.integration', { workspaceId: workspace(), packageName: selected() }); if (found.workspaceId === workspace() && (found.packageName === null || found.packageName === selected())) set(agentIntegration, found); return null }),
    startStream: () => void guarded(async () => { const id = selected(); if (!id) return null; const reply = await rpc.request('flutter.startLogStream', { workspaceId: workspace(), id }, { timeoutMs: 60000 }); return typeof reply === 'string' ? reply : reply.message }),
    stopStream: () => void guarded(async () => { const reply = await rpc.request('flutter.stopLogStream', { workspaceId: workspace() }, { timeoutMs: 30000 }); return typeof reply === 'string' ? reply : reply.message }),
    readLogs: () => void guarded(async () => { const request = generation(); const id = selected(); const found = await rpc.request('flutter.deviceLogs', { workspaceId: workspace(), id: id ?? '' }, { timeoutMs: 20000 }); if (request === generation() && found.workspaceId === workspace() && found.id === selected()) set(nativeLogs, found); return null }),
    clearLogs: () => set(nativeLogs, null)
  }
}
