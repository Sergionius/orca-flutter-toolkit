import { read, set } from 'orca'
import { nativeLogs, agentIntegration, agentSetup, agentSetupBusy, agentSetupPreview, agentSetupResult } from '../state/tools.ts'
import type { AgentSetupRequest } from '../../../contracts/agent.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createToolsActions(rpc: Rpc, generation: () => number, workspace: () => string | null, selected: () => string | null, packageName: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  const scope = () => ({ workspaceId: workspace(), packageName: packageName() })
  const matches = (request: number, reply: ReturnType<typeof scope>) => request === generation() && reply.workspaceId === workspace() && reply.packageName === packageName()
  const loadSetup = async (name = 'agent.setup') => {
    const request = generation()
    const found = await rpc.request(name, scope())
    if (matches(request, found)) set(agentSetup, found)
  }
  let sequence = 0
  const observe = async () => {
    if (!workspace() || !packageName()) return
    const id = ++sequence
    const request = generation()
    const found = await rpc.request('agent.integration', scope())
    if (id === sequence && matches(request, found)) set(agentIntegration, found)
  }
  const prepare = (name: string, value: AgentSetupRequest) => void guarded(async () => {
    if (read(agentSetupBusy)) return
    const request = generation()
    set(agentSetupBusy, true); set(agentSetupPreview, null); set(agentSetupResult, null)
    try {
      const found = await rpc.request(name, { ...value, ...scope() })
      if (matches(request, found)) set(agentSetupPreview, found)
    } finally { if (request === generation()) set(agentSetupBusy, false) }
  })
  return {
    observe,
    refreshAgentIntegration: () => void guarded(observe),
    loadAgentSetup: () => void guarded(() => loadSetup()),
    prepareAgentSetup: (value: AgentSetupRequest) => prepare('agent.setup.prepare', value),
    updateAgentSetup: (value: AgentSetupRequest) => prepare('agent.setup.update', value),
    removeAgentSetup: (value: AgentSetupRequest) => prepare('agent.setup.remove', value),
    applyAgentSetup: () => void guarded(async () => {
      const preview = read(agentSetupPreview)
      const request = generation()
      if (!preview || !matches(request, preview) || read(agentSetupBusy)) return
      set(agentSetupBusy, true); set(agentSetupPreview, null)
      try {
        const result = await rpc.request('agent.setup.apply', { ...scope(), previewId: preview.id })
        if (matches(request, result)) { set(agentSetupResult, result); await loadSetup('agent.setup.check') }
      } finally { if (request === generation()) set(agentSetupBusy, false) }
    }),
    checkAgentSetup: () => void guarded(() => loadSetup('agent.setup.check')),
    startStream: () => void guarded(async () => { const id = selected(); if (!id) return null; const reply = await rpc.request('flutter.startLogStream', { workspaceId: workspace(), id }, { timeoutMs: 60000 }); return typeof reply === 'string' ? reply : reply.message }),
    stopStream: () => void guarded(async () => { const reply = await rpc.request('flutter.stopLogStream', { workspaceId: workspace() }, { timeoutMs: 30000 }); return typeof reply === 'string' ? reply : reply.message }),
    readLogs: () => void guarded(async () => { const request = generation(); const id = selected(); const found = await rpc.request('flutter.deviceLogs', { workspaceId: workspace(), id: id ?? '' }, { timeoutMs: 20000 }); if (request === generation() && found.workspaceId === workspace() && found.id === selected()) set(nativeLogs, found); return null }),
    clearLogs: () => set(nativeLogs, null)
  }
}
