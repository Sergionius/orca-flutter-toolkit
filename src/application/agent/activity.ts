import type { AgentActivity, AgentActivityEvent } from './ports.ts'

function isNewer(next: AgentActivityEvent, previous: AgentActivityEvent): boolean {
  const nextStarted = next.stateStartedAt ?? next.receivedAt
  const previousStarted = previous.stateStartedAt ?? previous.receivedAt
  if (nextStarted !== previousStarted) return nextStarted > previousStarted
  return next.receivedAt > previous.receivedAt
}

export function createAgentActivity(): AgentActivity {
  const events = new Map<string, Map<string, AgentActivityEvent>>()
  const listeners = new Set<(event: AgentActivityEvent) => void>()

  const accept = (event: AgentActivityEvent) => {
    if (!event.workspaceId || !event.agentId || !event.paneKey) return false
    let workspace = events.get(event.workspaceId)
    if (!workspace) {
      workspace = new Map()
      events.set(event.workspaceId, workspace)
    }
    const previous = workspace.get(event.agentId)
    if (previous && !isNewer(event, previous)) return false
    workspace.set(event.agentId, event)
    for (const listener of listeners) listener(event)
    return true
  }

  return {
    accept,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    current(workspaceId) {
      return [...(events.get(workspaceId)?.values() ?? [])]
        .sort((a, b) => (a.receivedAt - b.receivedAt) || a.agentId.localeCompare(b.agentId))
    },
    clear(workspaceId) {
      if (workspaceId === undefined) events.clear()
      else events.delete(workspaceId)
    },
    dispose() { events.clear(); listeners.clear() }
  }
}
