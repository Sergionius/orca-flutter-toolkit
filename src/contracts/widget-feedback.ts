import type { WidgetSourcePosition } from './devtools.ts'

export type WidgetFeedbackIntent = 'change' | 'question'
export type WidgetFeedbackAnnotation = {
  id: string
  intent: WidgetFeedbackIntent
  widgetName: string
  visualId?: string
  source: WidgetSourcePosition | null
  widgetPath: string[]
  comment: string
}
export type WidgetFeedbackDraft = {
  intent: WidgetFeedbackIntent
  comment: string
}
export type WidgetFeedbackContext = {
  workspaceId: string
  packageName: string | null
  runId: string
}
export type WidgetFeedbackSnapshot = {
  context: WidgetFeedbackContext | null
  draft: WidgetFeedbackDraft
  annotations: WidgetFeedbackAnnotation[]
}
export type WidgetFeedbackCopyInput = WidgetFeedbackContext & {
  annotations: WidgetFeedbackAnnotation[]
}
export type WidgetFeedbackSendInput = WidgetFeedbackCopyInput & {
  agentId: string
}

export type WidgetFeedbackAgentState = 'working' | 'blocked' | 'waiting' | 'done'
export type WidgetFeedbackAgent = {
  id: string
  label: string
  agent: 'Pi' | 'Codex' | 'Claude Code'
  state: WidgetFeedbackAgentState
  sessionId: string | null
  canSend: boolean
}
export type WidgetFeedbackAgentsSnapshot = {
  workspaceId: string | null
  generation: number
  status: 'ready' | 'unavailable'
  agents: WidgetFeedbackAgent[]
  error: string | null
}
export type WidgetFeedbackAgentsInput = {
  workspaceId: string
}
