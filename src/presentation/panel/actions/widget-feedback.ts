import { read, set } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackAgent, WidgetFeedbackAnnotation, WidgetFeedbackContext, WidgetFeedbackIntent } from '../../../contracts/widget-feedback.ts'
import { MAX_ANNOTATIONS, MAX_COMMENT_LENGTH, formatWidgetFeedbackMarkdown, validateComment } from '../../../domain/devtools/widget-feedback.ts'
import { widgetFeedback, widgetFeedbackAgentId, widgetFeedbackAgents, widgetFeedbackMessage, widgetFeedbackSending, widgetFeedbackSendArmed, ensureWidgetFeedback } from '../state/widget-feedback.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
function contextOf(workspaceId: () => string | null, packageName: () => string | null, runId: () => string | null): WidgetFeedbackContext | null {
  const workspace = workspaceId(); const run = runId(); return workspace && run ? { workspaceId: workspace, packageName: packageName(), runId: run } : null
}
function currentAnnotation(picker: WidgetPickerSnapshot | null, parentIndex: number): Omit<WidgetFeedbackAnnotation, 'id' | 'intent' | 'comment'> | null {
  const widget = picker?.widget; if (!widget) return null
  const candidates = [{ name: widget.name, source: widget.source }, ...widget.parents]
  const selected = candidates[Math.min(parentIndex, candidates.length - 1)] ?? candidates[0]
  // The exported path reads from the root available element down to the selected candidate.
  return selected ? { widgetName: selected.name, source: selected.source, widgetPath: candidates.slice(Math.min(parentIndex, candidates.length - 1)).map((item) => item.name).reverse() } : null
}
export function createWidgetFeedbackActions(rpc: Rpc, workspaceId: () => string | null, packageName: () => string | null, runId: () => string | null, picker: () => WidgetPickerSnapshot | null, parentIndex: () => number, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  const context = () => contextOf(workspaceId, packageName, runId)
  const update = (patch: (current: ReturnType<typeof ensureWidgetFeedback>) => ReturnType<typeof ensureWidgetFeedback>) => { const ctx = context(); if (ctx) set(widgetFeedback, patch(ensureWidgetFeedback(ctx))) }
  return {
    intent: (intent: WidgetFeedbackIntent) => update((state) => ({ ...state, draft: { ...state.draft, intent } })),
    comment: (comment: string) => update((state) => ({ ...state, draft: { ...state.draft, comment: comment.slice(0, MAX_COMMENT_LENGTH) } })),
    add: () => {
      const ctx = context(); const current = ctx ? ensureWidgetFeedback(ctx) : null; const selected = currentAnnotation(picker(), parentIndex())
      if (!current || !selected) { set(widgetFeedbackMessage, 'Select a widget before adding an annotation.'); return }
      if (!validateComment(current.draft.comment)) { set(widgetFeedbackMessage, 'Enter a comment before adding an annotation.'); return }
      if (current.annotations.length >= MAX_ANNOTATIONS) { set(widgetFeedbackMessage, 'The annotation limit has been reached.'); return }
      set(widgetFeedback, { ...current, annotations: [...current.annotations, { ...selected, id: `${Date.now()}-${current.annotations.length}`, intent: current.draft.intent, comment: current.draft.comment.trim() }] })
      set(widgetFeedbackMessage, null)
    },
    edit: (id: string) => update((state) => { const item = state.annotations.find((entry) => entry.id === id); return item ? { ...state, draft: { intent: item.intent, comment: item.comment }, annotations: state.annotations.filter((entry) => entry.id !== id) } : state }),
    remove: (id: string) => update((state) => ({ ...state, annotations: state.annotations.filter((entry) => entry.id !== id) })),
    clear: () => {
      if (read(widgetFeedbackMessage) !== 'Clear annotations? Press again to confirm.') { set(widgetFeedbackMessage, 'Clear annotations? Press again to confirm.'); return }
      update((state) => ({ ...state, annotations: [] })); set(widgetFeedbackMessage, null)
    },
    markdown: () => formatWidgetFeedbackMarkdown(read(widgetFeedback)?.annotations ?? []),
    loadAgents: () => void guarded(async () => {
      const workspace = workspaceId()
      if (!workspace) return null
      const request = generation()
      const found = await rpc.request('flutter.widgetFeedback.agents', { workspaceId: workspace }, { timeoutMs: 30000 })
      if (request === generation() && workspace === workspaceId()) { set(widgetFeedbackAgents, found); if (!found.agents.some((agent: WidgetFeedbackAgent) => agent.id === read(widgetFeedbackAgentId))) set(widgetFeedbackAgentId, null) }
      return null
    }),
    selectAgent: (id: string | null) => {
      const found = read(widgetFeedbackAgents)?.agents.find((agent) => agent.id === id)
      set(widgetFeedbackAgentId, found ? id : null); set(widgetFeedbackSendArmed, false)
    },
    send: async () => {
      const ctx = context(); const state = ctx ? ensureWidgetFeedback(ctx) : null; const agentId = read(widgetFeedbackAgentId)
      if (!ctx || !state?.annotations.length || !agentId) { set(widgetFeedbackMessage, 'Select an available AI agent and add at least one annotation.'); return }
      const agent = read(widgetFeedbackAgents)?.agents.find((item) => item.id === agentId)
      if (!agent?.canSend) { set(widgetFeedbackMessage, 'The selected AI agent is no longer available.'); set(widgetFeedbackAgentId, null); return }
      if (!read(widgetFeedbackSendArmed)) { set(widgetFeedbackSendArmed, true); set(widgetFeedbackMessage, 'Review the message and press Send to Agent again to confirm.'); return }
      if (read(widgetFeedbackSending)) return
      const annotations = state.annotations.slice(); set(widgetFeedbackSending, true); set(widgetFeedbackSendArmed, false)
      try {
        await rpc.request('flutter.widgetFeedback.send', { ...ctx, agentId, annotations }, { timeoutMs: 30000 })
        const current = read(widgetFeedback)
        if (current?.context?.workspaceId === ctx.workspaceId && current.context.runId === ctx.runId) {
          const sent = new Map(annotations.map((item) => [item.id, JSON.stringify(item)]))
          set(widgetFeedback, { ...current, annotations: current.annotations.filter((item) => sent.get(item.id) !== JSON.stringify(item)) })
        }
        set(widgetFeedbackMessage, 'Feedback accepted by the terminal.')
      } catch (error) { set(widgetFeedbackMessage, error instanceof Error ? error.message : 'Feedback could not be sent.') }
      finally { set(widgetFeedbackSending, false) }
    },
    copy: async () => {
      const ctx = context(); const state = ctx ? ensureWidgetFeedback(ctx) : null; if (!ctx || !state?.annotations.length) { set(widgetFeedbackMessage, 'Add at least one annotation before copying.'); return }
      try { await rpc.request('flutter.widgetFeedback.copy', { ...ctx, annotations: state.annotations }, { timeoutMs: 30000 }); set(widgetFeedbackMessage, 'Feedback copied.') }
      catch (error) { set(widgetFeedbackMessage, error instanceof Error ? error.message : 'Clipboard is unavailable.') }
    }
  }
}
