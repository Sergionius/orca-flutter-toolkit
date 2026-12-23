export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'
export type AgentOutcome = 'success' | 'cancelled' | 'error' | 'unknown'
export type AgentActivityStatus = AgentState | AgentOutcome

export type AgentActivityEvent = {
  workspaceId: string
  agentId: string
  paneKey: string
  terminalId: string | null
  sessionId: string | null
  state: AgentState
  status: AgentActivityStatus
  outcome: AgentOutcome | null
  receivedAt: number
  stateStartedAt: number | null
}

export type AgentActivitySource = {
  subscribe(listener: (event: AgentActivityEvent) => void): () => void
  list?(workspaceId: string): Promise<AgentActivityEvent[]>
  dispose(): void
}

export type AgentActivity = {
  accept(event: AgentActivityEvent): boolean
  current(workspaceId: string): readonly AgentActivityEvent[]
  clear(workspaceId?: string): void
  dispose(): void
}
