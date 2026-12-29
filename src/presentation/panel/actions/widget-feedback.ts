import { read, set } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackAgent, WidgetFeedbackContext, WidgetFeedbackIntent } from '../../../contracts/widget-feedback.ts'
import { MAX_ANNOTATIONS, MAX_COMMENT_LENGTH, validateComment } from '../../../domain/devtools/widget-feedback.ts'
import { widgetFeedback, widgetFeedbackAgentId, widgetFeedbackAgents, widgetFeedbackMessage, widgetFeedbackSending, ensureWidgetFeedback, draftAnnotation, feedbackItems, type FeedbackState } from '../state/widget-feedback.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
let nextId = 0
export function createWidgetFeedbackActions(rpc: Rpc, workspaceId: () => string | null, packageName: () => string | null, runId: () => string | null, picker: () => WidgetPickerSnapshot | null, parentIndex: () => number, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  const context = (): WidgetFeedbackContext | null => {
    const workspace = workspaceId(); const run = runId()
    return workspace && run ? { workspaceId: workspace, packageName: packageName(), runId: run } : null
  }
  const update = (patch: (current: FeedbackState) => FeedbackState) => {
    const ctx = context(); if (!ctx) return
    set(widgetFeedbackMessage, null)
    set(widgetFeedback, patch(ensureWidgetFeedback(ctx)))
  }
  const change = (patch: Partial<FeedbackState['draft']>) => update(state => state.editing
    ? { ...state, editing: { ...state.editing, ...patch } }
    : { ...state, draft: { ...state.draft, ...patch } })
  return {
    intent: (intent: WidgetFeedbackIntent) => change({ intent }),
    comment: (comment: string) => change({ comment: comment.slice(0, MAX_COMMENT_LENGTH) }),
    target: (target: FeedbackState['target']) => update(state => ({ ...state, target })),
    add: () => update(state => {
      const edited = state.editing
      if (edited) {
        const comment = validateComment(edited.comment)
        if (!comment) return state
        return { ...state, editing: null, target: 'list', annotations: state.annotations.map(item => item.id === edited.id ? { ...edited, comment } : item) }
      }
      const item = draftAnnotation(state, picker(), parentIndex())
      if (!item) { set(widgetFeedbackMessage, 'Enter a comment before adding an annotation.'); return state }
      if (state.annotations.length >= MAX_ANNOTATIONS) { set(widgetFeedbackMessage, 'The annotation limit has been reached.'); return state }
      const id = `annotation-${++nextId}`
      const staleIds = state.staleGeneration === picker()?.generation ? [...state.staleIds, id] : state.staleIds
      return { ...state, target: 'list', staleIds, annotations: [...state.annotations, { ...item, id }] }
    }),
    edit: (id: string | null) => update(state => ({ ...state, editing: state.annotations.find(item => item.id === id) ?? null })),
    remove: (id: string) => update(state => ({ ...state, annotations: state.annotations.filter(item => item.id !== id), staleIds: state.staleIds.filter(value => value !== id) })),
    clear: () => {
      if (read(widgetFeedbackMessage) !== 'Clear annotations? Press again to confirm.') { set(widgetFeedbackMessage, 'Clear annotations? Press again to confirm.'); return }
      update(state => ({ ...state, annotations: [], staleIds: [], target: 'draft' }))
    },
    loadAgents: () => void guarded(async () => {
      const workspace = workspaceId()
      if (!workspace) return null
      const request = generation()
      const found = await rpc.request('flutter.widgetFeedback.agents', { workspaceId: workspace }, { timeoutMs: 30000 })
      if (request === generation() && workspace === workspaceId()) {
        set(widgetFeedbackAgents, found)
        if (!found.agents.some((agent: WidgetFeedbackAgent) => agent.id === read(widgetFeedbackAgentId))) set(widgetFeedbackAgentId, null)
      }
      return null
    }),
    selectAgent: (id: string | null) => {
      const found = read(widgetFeedbackAgents)?.agents.find(agent => agent.id === id)
      set(widgetFeedbackAgentId, found ? id : null)
    },
    send: async () => {
      const ctx = context(); const agentId = read(widgetFeedbackAgentId)
      if (!ctx || !agentId || read(widgetFeedbackSending)) return
      const state = ensureWidgetFeedback(ctx)
      const annotations = feedbackItems(state, picker(), parentIndex())
      if (!annotations.length) return
      const agent = read(widgetFeedbackAgents)?.agents.find(item => item.id === agentId)
      if (!agent?.canSend) { set(widgetFeedbackMessage, 'The selected AI agent is no longer available.'); set(widgetFeedbackAgentId, null); return }
      const payload = { ...ctx, agentId, annotations }
      set(widgetFeedbackSending, true); set(widgetFeedbackMessage, null)
      try {
        await rpc.request('flutter.widgetFeedback.send', payload, { timeoutMs: 30000 })
        const current = read(widgetFeedback)
        if (!current || current.context !== state.context) return
        if (annotations[0].id === 'draft') {
          if (current.draft === state.draft && JSON.stringify(draftAnnotation(current, picker(), parentIndex())) === JSON.stringify(annotations[0])) {
            set(widgetFeedback, { ...current, draft: { ...current.draft, comment: '' }, target: current.annotations.length ? 'list' : 'draft' })
          }
        } else {
          const remaining = current.annotations.filter(item => !annotations.includes(item) || current.editing?.id === item.id)
          set(widgetFeedback, { ...current, annotations: remaining, staleIds: current.staleIds.filter(id => remaining.some(item => item.id === id)) })
        }
        set(widgetFeedbackMessage, 'Feedback accepted by the terminal.')
      } catch (error) { set(widgetFeedbackMessage, error instanceof Error ? error.message : 'Feedback could not be sent.') }
      finally { set(widgetFeedbackSending, false) }
    },
    copy: async () => {
      const ctx = context(); if (!ctx) return
      const annotations = feedbackItems(ensureWidgetFeedback(ctx), picker(), parentIndex())
      if (!annotations.length) return
      try { await rpc.request('flutter.widgetFeedback.copy', { ...ctx, annotations }, { timeoutMs: 30000 }); set(widgetFeedbackMessage, 'Feedback copied.') }
      catch (error) { set(widgetFeedbackMessage, error instanceof Error ? error.message : 'Clipboard is unavailable.') }
    }
  }
}
