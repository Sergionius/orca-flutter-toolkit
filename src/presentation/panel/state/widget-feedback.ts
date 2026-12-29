import { atom, read, set } from 'orca'
import type { WidgetFeedbackContext, WidgetFeedbackIntent, WidgetFeedbackSnapshot } from '../../../contracts/widget-feedback.ts'

export const widgetFeedback = atom<WidgetFeedbackSnapshot | null>(null)
export const widgetFeedbackMessage = atom<string | null>(null)

export function ensureWidgetFeedback(context: WidgetFeedbackContext): WidgetFeedbackSnapshot {
  const current = read(widgetFeedback)
  if (!current || JSON.stringify(current.context) !== JSON.stringify(context)) {
    const next = { context, draft: { intent: 'change' as WidgetFeedbackIntent, comment: '' }, annotations: [] }
    set(widgetFeedback, next); set(widgetFeedbackMessage, null); return next
  }
  return current
}
export function resetWidgetFeedback(): void { set(widgetFeedback, null); set(widgetFeedbackMessage, null) }
