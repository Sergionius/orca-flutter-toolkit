import type { SelectedWidget, WidgetPickerSnapshot, WidgetPickerContext, WidgetPickerStatus, WidgetSourcePosition } from '../../contracts/devtools.ts'
import { sameRun, type DevToolsRun } from './ports.ts'

export type { WidgetPickerSnapshot, WidgetPickerContext, WidgetPickerStatus }

type PickerAdapter = {
  start: (uri: string) => Promise<void>
  cancel: () => Promise<void>
}

export type WidgetPickerPorts = {
  workspace: () => Promise<{ id: string; path: string | null }>
  packageName: () => string | null
  activeRun: (workspaceId: string) => DevToolsRun | null
  picker: (onSelected: (widget: SelectedWidget) => void, onError?: (error: Error) => void) => PickerAdapter
  isInside: (root: string, file: string) => boolean
  relativePath: (root: string, file: string) => string
  onChange?: (snapshot: WidgetPickerSnapshot) => void
}

export type WidgetPickerService = {
  snapshot: () => WidgetPickerSnapshot
  start: () => Promise<WidgetPickerSnapshot>
  cancel: () => Promise<void>
  invalidate: () => void
  dispose: () => void
}

const idle = (): WidgetPickerSnapshot => ({ status: 'idle', context: null, generation: 0, widget: null, error: null })

export function createWidgetPickerService(ports: WidgetPickerPorts): WidgetPickerService {
  let state = idle()
  let operation = 0
  let disposed = false
  let activeAdapter: PickerAdapter | null = null

  const publish = () => ports.onChange?.(state)
  const safeWidget = (widget: SelectedWidget, root: string): SelectedWidget => {
    const source = (position: WidgetSourcePosition | null): WidgetSourcePosition | null => {
      if (!position || !ports.isInside(root, position.file)) return null
      return { ...position, file: ports.relativePath(root, position.file) }
    }
    return { ...widget, source: source(widget.source), parents: widget.parents.map((parent) => ({ ...parent, source: source(parent.source) })) }
  }

  const stop = async () => {
    const adapter = activeAdapter
    activeAdapter = null
    if (adapter) {
      try { await adapter.cancel() } catch { /* best effort */ }
    }
  }

  const start = async () => {
    if (disposed) throw new Error('Widget picker is disposed.')
    const token = ++operation
    await stop()
    const ws = await ports.workspace()
    if (!ws.path) throw new Error('Widget selection needs a local workspace.')
    const run = ports.activeRun(ws.id)
    if (!run || run.done || run.mode !== 'debug' || !run.links.vmService) {
      state = { ...idle(), generation: token, error: 'Widget selection needs an active Debug Run with VM Service.' }
      publish()
      throw new Error(state.error ?? 'Widget selection is unavailable.')
    }
    // The public runId mirrors the run history id used by composition and panel RPC;
    // workspace/path-based synthetic ids are never substituted for a missing run identity.
    const context: WidgetPickerContext = { workspaceId: ws.id, packageName: ports.packageName(), runId: run.historyId ?? run.runId ?? '' }
    state = { status: 'connecting', context, generation: token, widget: null, error: null }
    publish()
    const selected = (widget: SelectedWidget) => {
      if (token !== operation || disposed || !sameRun(ports.activeRun(ws.id), run)) return
      state = { ...state, status: 'loading', error: null }
      publish()
      state = { ...state, status: 'selected', widget: safeWidget(widget, ws.path!), error: null }
      publish()
    }
    // The adapter is connected through DevTools ports; it reports selections via its callback.
    const adapter = ports.picker(selected, (error) => {
      if (token !== operation || disposed) return
      state = { ...state, status: 'error', error: error.message }
      publish()
    })
    activeAdapter = adapter
    // The bound run finishing releases its adapter even when activeRun() is already empty;
    // the operation token keeps a late close from cancelling a newer selection.
    void run.closed?.then(() => {
      if (token === operation && !disposed) void cancel()
    })
    try {
      await adapter.start(run.links.vmService)
      if (token !== operation || disposed || !sameRun(ports.activeRun(ws.id), run)) throw new Error('Flutter session changed.')
      // A selection that arrived while connecting is not overwritten back to waiting.
      if (state.status === 'connecting') {
        state = { ...state, status: 'waiting' }
        publish()
      }
      return state
    } catch (error) {
      if (token !== operation || disposed) throw error
      await stop()
      state = { ...state, status: 'error', error: error instanceof Error ? error.message : 'Widget selection failed.' }
      publish()
      throw error
    }
  }

  const cancel = async () => {
    ++operation
    await stop()
    if (!disposed) { state = { ...idle(), generation: operation }; publish() }
  }

  const invalidate = () => { void cancel() }

  return {
    snapshot: () => state,
    start,
    cancel,
    invalidate,
    dispose() { if (disposed) return; disposed = true; void stop() }
  }
}
