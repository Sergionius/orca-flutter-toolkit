import type { WidgetSourcePosition } from './devtools.ts'

export type WidgetFeedbackIntent = 'change' | 'question'
export type WidgetFeedbackAnnotation = {
  id: string
  intent: WidgetFeedbackIntent
  widgetName: string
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
