export type AgentAutoRefreshMode = 'off' | 'reload' | 'smart'
export type AgentIntegrationStatus = 'disabled' | 'unavailable' | 'idle' | 'tracking' | 'waiting' | 'refreshing' | 'reload complete' | 'restart complete' | 'manual action required' | 'error'

export type AgentIntegrationState = {
  workspaceId: string | null
  packageName: string | null
  mode: AgentAutoRefreshMode
  status: AgentIntegrationStatus
  reason: string | null
  lastOperation: 'reload' | 'restart' | 'native rebuild' | null
  lastMessage: string | null
  agentEvents: 'available' | 'unavailable'
  agentBridge: 'enabled' | 'disabled' | 'unavailable'
}
