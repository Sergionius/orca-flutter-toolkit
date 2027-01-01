import type { WidgetFeedbackAgent, WidgetFeedbackAgentsSnapshot } from '../../contracts/widget-feedback.ts'

type InternalAgent = WidgetFeedbackAgent & { terminalId: string }
type FeedbackAgentsPort = {
  list(workspaceId: string): Promise<{ agents: InternalAgent[]; workspaceVerified: boolean }>
  send(workspaceId: string, agentId: string, text: string, guard?: () => boolean): Promise<{ accepted: boolean }>
  subscribe(listener: (workspaceId: string | null) => void): () => void
  dispose(): void
}
function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && (error.code === 'capability_denied' || error.code === 'not_permitted')) return 'Agent access is not permitted.'
  if (error instanceof Error) return error.message
  return 'Agent list is unavailable.'
}

export type WidgetFeedbackAgentsService = {
  list(workspaceId: string): Promise<WidgetFeedbackAgentsSnapshot>
  send(workspaceId: string, agentId: string, text: string, guard?: () => boolean): Promise<{ accepted: boolean }>
  snapshot(workspaceId: string | null): WidgetFeedbackAgentsSnapshot
  subscribe(listener: (snapshot: WidgetFeedbackAgentsSnapshot) => void): () => void
  dispose(): void
}

type Options = {
  adapter: FeedbackAgentsPort
  currentWorkspace: () => string | null
}

const empty = (workspaceId: string | null, generation = 0): WidgetFeedbackAgentsSnapshot => ({ workspaceId, generation, status: 'ready', agents: [], error: null })

export function createWidgetFeedbackAgents(options: Options): WidgetFeedbackAgentsService {
  let generation = 0
  let current = empty(options.currentWorkspace())
  const listeners = new Set<(snapshot: WidgetFeedbackAgentsSnapshot) => void>()
  let request = 0

  const publish = (snapshot: WidgetFeedbackAgentsSnapshot) => {
    current = snapshot
    for (const listener of listeners) listener(snapshot)
    return snapshot
  }
  const list = async (workspaceId: string): Promise<WidgetFeedbackAgentsSnapshot> => {
    const sequence = ++request
    generation += 1
    try {
      const result = await options.adapter.list(workspaceId)
      if (sequence !== request || options.currentWorkspace() !== workspaceId) return current
      const snapshot = result.workspaceVerified
        ? { workspaceId, generation, status: 'ready' as const, agents: result.agents.map(({ terminalId: _terminalId, ...agent }) => agent), error: null }
        : { ...empty(workspaceId, generation), status: 'unavailable' as const, error: 'Agent workspace could not be verified.' }
      return publish(snapshot)
    } catch (error) {
      if (sequence !== request) return current
      return publish({ ...empty(workspaceId, generation), status: 'unavailable', error: errorMessage(error) })
    }
  }

  const send = async (workspaceId: string, agentId: string, text: string, guard?: () => boolean) => {
    if (options.currentWorkspace() !== workspaceId) throw new Error('Workspace changed. Try again.')
    const result = await options.adapter.send(workspaceId, agentId, text, () => options.currentWorkspace() === workspaceId && (!guard || guard()))
    if (!result.accepted) throw new Error('The terminal did not accept the feedback.')
    if (options.currentWorkspace() !== workspaceId) throw new Error('Workspace changed. Try again.')
    return result
  }

  const unsubscribe = options.adapter.subscribe((workspaceId) => {
    const currentWorkspace = options.currentWorkspace()
    if (!currentWorkspace || workspaceId !== null && workspaceId !== currentWorkspace) return
    void list(currentWorkspace).then((snapshot) => publish(snapshot))
  })

  return {
    list,
    send,
    snapshot(workspaceId) { return current.workspaceId === workspaceId ? current : empty(workspaceId, generation) },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    dispose() { request += 1; unsubscribe(); options.adapter.dispose(); listeners.clear() }
  }
}

export type { WidgetFeedbackAgent }
