import type { PluginEvents } from 'orca/host'
import type { OrcaAPI } from '../../orca-ambient.ts'
import type { WidgetFeedbackAgent, WidgetFeedbackAgentState } from '../../contracts/widget-feedback.ts'

type AgentRecord = {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: WidgetFeedbackAgentState
  stateStartedAt: number
  sessionId?: string | null
}
type AgentListResult = { agents: AgentRecord[] }
type AgentChange = PluginEvents['agent.status.changed']
type ContextChange = PluginEvents['workspace.changed']
type AdapterAgent = WidgetFeedbackAgent & { terminalId: string }

const supported = new Map<string, WidgetFeedbackAgent['agent']>([
  ['pi', 'Pi'],
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
  ['claude code', 'Claude Code']
])

function recognized(value: string | null): WidgetFeedbackAgent['agent'] | null {
  if (!value) return null
  const normalized = value.trim().toLowerCase()
  for (const [name, label] of supported) if (normalized === name || normalized.startsWith(`${name} `)) return label
  return null
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    if (error.code === 'capability_denied' || error.code === 'not_permitted') return 'Agent access is not permitted.'
    if (error.code === 'unknown_method' || error.code === 'unavailable') return 'Agent list is unavailable in this Orca version.'
  }
  return error instanceof Error ? error.message : 'Agent list is unavailable.'
}

function recipientId(agent: AgentRecord): string {
  return `${agent.terminalId}:${agent.sessionId ?? 'no-session'}`
}

function mapAgents(records: AgentRecord[]): AdapterAgent[] {
  const used = new Set<string>()
  const result: AdapterAgent[] = []
  for (const record of records) {
    if (!record.terminalId || used.has(record.terminalId)) continue
    const label = recognized(record.agent)
    if (!label) continue
    used.add(record.terminalId)
    const id = recipientId(record)
    result.push({
      id,
      terminalId: record.terminalId,
      label: record.title?.trim() || label,
      agent: label,
      state: record.state,
      sessionId: record.sessionId ?? null,
      canSend: record.state === 'done'
    })
  }
  const counts = new Map<string, number>()
  for (const item of result) counts.set(item.label, (counts.get(item.label) ?? 0) + 1)
  const indexes = new Map<string, number>()
  return result.map((item) => {
    if ((counts.get(item.label) ?? 0) < 2) return item
    const index = (indexes.get(item.label) ?? 0) + 1
    indexes.set(item.label, index)
    return { ...item, label: `${item.label} · ${item.agent} ${index}` }
  })
}

export type FeedbackAgentsAdapter = {
  list(workspaceId: string): Promise<{ agents: AdapterAgent[]; workspaceVerified: boolean }>
  send(workspaceId: string, agentId: string, text: string, guard?: () => boolean): Promise<{ accepted: boolean }>
  subscribe(listener: (workspaceId: string | null) => void): () => void
  dispose(): void
}

export function createFeedbackAgentsAdapter(orca: OrcaAPI): FeedbackAgentsAdapter {
  const listeners = new Set<(workspaceId: string | null) => void>()
  const subscriptions = orca.events ? [
    orca.events.on('agent.status.changed', (event: AgentChange) => listeners.forEach((listener) => listener(event.workspaceId))),
    orca.events.on('workspace.changed', (event: ContextChange) => listeners.forEach((listener) => listener(event.context?.workspaceId ?? null)))
  ] : []

  const list = async (workspaceId: string) => {
    if (!orca.host.has('agents.list')) throw new Error('Agent list is unavailable in this Orca version.')
    let verified = true
    let result: AgentListResult
    if (orca.api.minor >= 10) {
      result = await orca.host.call('agents.list', { workspaceId })
    } else {
      const before = await orca.host.call('workspace.readContext', {})
      if (before?.workspaceId !== workspaceId) return { agents: [], workspaceVerified: false }
      result = await orca.host.call('agents.list', {})
      const after = await orca.host.call('workspace.readContext', {})
      verified = after?.workspaceId === workspaceId
      if (!verified) return { agents: [], workspaceVerified: false }
    }
    return { agents: mapAgents(result.agents), workspaceVerified: verified }
  }

  const send = async (workspaceId: string, agentId: string, text: string, guard?: () => boolean) => {
    const result = await list(workspaceId)
    if (!result.workspaceVerified) throw new Error('Agent workspace could not be verified.')
    const agent = result.agents.find((item) => item.id === agentId)
    if (!agent || !agent.canSend || guard?.() === false) throw new Error('The selected AI agent is no longer available.')
    const response = await orca.host.call('terminal.sendText', { terminalId: agent.terminalId, text, enter: true }) as { accepted?: unknown }
    return { accepted: response?.accepted === true }
  }

  return {
    list,
    send,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    dispose() { for (const subscription of subscriptions) subscription.dispose(); listeners.clear() }
  }
}

export type { AdapterAgent }
export { errorMessage }
