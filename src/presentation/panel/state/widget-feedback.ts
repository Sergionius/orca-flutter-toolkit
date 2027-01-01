import { atom, read, set } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackAgentsSnapshot, WidgetFeedbackAnnotation, WidgetFeedbackContext, WidgetFeedbackSnapshot } from '../../../contracts/widget-feedback.ts'
import { validateComment } from '../../../domain/devtools/widget-feedback.ts'

export type FeedbackState = WidgetFeedbackSnapshot & {
  editing: WidgetFeedbackAnnotation | null
  target: 'draft' | 'list'
  staleGeneration: number | null
  staleIds: string[]
}
export const widgetFeedback = atom<FeedbackState | null>(null)
export const widgetFeedbackMessage = atom<string | null>(null)
export const widgetFeedbackAgents = atom<WidgetFeedbackAgentsSnapshot | null>(null)
export const widgetFeedbackAgentId = atom<string | null>(null)
export const widgetFeedbackSending = atom<boolean>(false)

export function ensureWidgetFeedback(context: WidgetFeedbackContext): FeedbackState {
  const current = read(widgetFeedback)
  if (current?.context?.workspaceId === context.workspaceId && current.context.runId === context.runId && current.context.packageName === context.packageName) return current
  const next: FeedbackState = { context, draft: { intent: 'change', comment: '' }, annotations: [], editing: null, target: 'draft', staleGeneration: null, staleIds: [] }
  set(widgetFeedback, next); set(widgetFeedbackMessage, null)
  return next
}

export function draftAnnotation(state: FeedbackState, picker: WidgetPickerSnapshot | null, parentIndex: number): WidgetFeedbackAnnotation | null {
  const widget = picker?.widget
  const comment = validateComment(state.draft.comment)
  if (!widget || !comment || !state.context || picker.context?.runId !== state.context.runId || picker.context.workspaceId !== state.context.workspaceId || picker.context.packageName !== state.context.packageName) return null
  const candidates = [widget, ...widget.parents]
  const selected = candidates[parentIndex]
  if (!selected) return null
  return { id: 'draft', ...(parentIndex === 0 && widget.visualId ? { visualId: widget.visualId } : {}), intent: state.draft.intent, comment, widgetName: selected.name, source: selected.source, widgetPath: candidates.slice(parentIndex).map(item => item.name).reverse() }
}

// Preview, Copy and Send always operate on exactly one explicitly selected source.
export function feedbackItems(state: FeedbackState, picker: WidgetPickerSnapshot | null, parentIndex: number) {
  if (state.editing) return []
  if (state.target === 'list' && state.annotations.length) return state.annotations
  const item = draftAnnotation(state, picker, parentIndex)
  return item ? [item] : []
}

export function resetWidgetFeedback(): void {
  set(widgetFeedback, null); set(widgetFeedbackMessage, null); set(widgetFeedbackAgents, null)
  set(widgetFeedbackAgentId, null); set(widgetFeedbackSending, false)
}
