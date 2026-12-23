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

export type AgentFileSnapshot = ReadonlyMap<string, { readonly size: number; readonly mtimeMs: number; readonly hash: string }>

export type AgentChangeTracker = {
  snapshot(signal?: AbortSignal): Promise<AgentFileSnapshot>
  inspect?(signal?: AbortSignal): Promise<{ snapshot: AgentFileSnapshot; reliable: boolean; diagnostics: readonly string[] }>
  watch(listener: (path: string) => void, signal?: AbortSignal): () => void
}

export type AgentActivity = {
  accept(event: AgentActivityEvent): boolean
  subscribe(listener: (event: AgentActivityEvent) => void): () => void
  current(workspaceId: string): readonly AgentActivityEvent[]
  clear(workspaceId?: string): void
  dispose(): void
}
