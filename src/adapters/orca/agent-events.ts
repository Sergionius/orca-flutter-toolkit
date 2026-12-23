import type { OrcaAPI } from '../../orca-ambient.ts'
import type { AgentActivityEvent, AgentActivitySource, AgentOutcome, AgentState } from '../../application/agent/ports.ts'
import type { PluginEvents } from 'orca/host'

type AgentStatusChanged = PluginEvents['agent.status.changed']
type WorkspaceRow = { id: string }

type Options = {
  listWorkspaces?: () => Promise<WorkspaceRow[]>
}

const states = new Set<AgentState>(['working', 'blocked', 'waiting', 'done'])
function outcomeFor(event: AgentStatusChanged, state: AgentState): AgentOutcome | null {
  if (state !== 'done') return null
  switch (event.mainAgent?.outcome) {
    case 'success': return 'success'
    case 'cancellation': return 'cancelled'
    case 'failure': return 'error'
    case 'superseded':
    case 'interruption':
    case 'unconfirmed': return 'unknown'
    // Terminal agents can report working → done without a mainAgent outcome.
    case undefined: return null
  }
}

function statusFor(state: AgentState, outcome: AgentOutcome | null): AgentActivityEvent['status'] {
  return state === 'done' ? outcome ?? 'done' : state
}

export function createOrcaAgentEvents(orca: OrcaAPI, options: Options = {}): AgentActivitySource {
  const listeners = new Set<(event: AgentActivityEvent) => void>()
  const listWorkspaces = options.listWorkspaces ?? (async () => {
    const result = await orca.host.call('workspace.list', {})
    return result.workspaces.map(({ id }) => ({ id }))
  })

  const resolveWorkspaceId = async (event: AgentStatusChanged): Promise<string | null> => {
    // workspaceListId is the only event id with the same identity as workspace.list
    // and the Run service. Never fall back to the focused tab or an unverified id.
    if (event.workspaceListId) return event.workspaceListId
    if (!event.workspaceId) return null
    const workspaces = await listWorkspaces()
    return workspaces.some(({ id }) => id === event.workspaceId) ? event.workspaceId : null
  }

  const map = async (payload: AgentStatusChanged): Promise<AgentActivityEvent | null> => {
    const state = payload.mainAgent?.state ?? payload.state
    if (!states.has(state)) return null
    const workspaceId = await resolveWorkspaceId(payload)
    if (!workspaceId || !payload.paneKey) return null
    const outcome = outcomeFor(payload, state)
    return {
      workspaceId,
      // A terminal agent learns its provider sessionId mid-turn, so the id must stay pane-based
      // or the final done event would not match the working events of the same turn.
      agentId: payload.terminalId
        ? `terminal:${payload.terminalId}:pane:${payload.paneKey}`
        : `pane:${payload.paneKey}`,
      paneKey: payload.paneKey,
      terminalId: payload.terminalId ?? null,
      sessionId: payload.sessionId ?? null,
      state,
      status: statusFor(state, outcome),
      outcome,
      receivedAt: payload.receivedAt,
      stateStartedAt: payload.mainAgent?.stateStartedAt ?? null
    }
  }

  const subscription = orca.events.on('agent.status.changed', (payload) => {
    void map(payload).then((event) => {
      if (!event) return
      for (const listener of listeners) listener(event)
    })
  })

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async list(workspaceId) {
      if (!orca.host.has('agents.list')) return []
      const result = await orca.host.call('agents.list', { workspaceId })
      return result.agents.map((agent) => ({
        workspaceId,
        agentId: agent.terminalId
          ? `terminal:${agent.terminalId}:pane:${agent.terminalId}`
          : `pane:${agent.title ?? 'unknown'}`,
        paneKey: agent.terminalId ?? agent.title ?? 'unknown',
        terminalId: agent.terminalId,
        sessionId: agent.sessionId ?? null,
        state: agent.state,
        status: agent.state,
        outcome: null,
        receivedAt: Date.now(),
        stateStartedAt: agent.stateStartedAt
      }))
    },
    dispose() {
      subscription.dispose()
      listeners.clear()
    }
  }
}
