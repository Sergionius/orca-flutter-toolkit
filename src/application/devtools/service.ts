import { DEVTOOLS_PAGES, STATIC_DEVTOOLS_PAGES, pageTitle } from '../../domain/devtools/pages.ts'
import type { WidgetTreeSnapshot, WidgetTreeNode } from '../../contracts/devtools.ts'
import { validDeviceId } from '../../domain/devices/devices.ts'
import type { DebugSession } from '../../domain/devtools/debug-session.ts'
import type { DevToolsPorts, DevToolsRun, Tooling } from './ports.ts'
import { createWidgetPickerService, type WidgetPickerService } from './widget-picker.ts'

export type DevToolsService = {
  ensureTooling: () => Promise<Tooling>
  syncTooling: () => Promise<void>
  openSidebar: () => Promise<string>
  openDevToolsPage: (options?: { page?: string; debugSessionId?: string; requiresDebugSession?: boolean }, isCurrent?: () => boolean) => Promise<string>
  widgetPreview: () => Promise<string>
  widgetTree: () => Promise<WidgetTreeSnapshot>
  screenshot: () => Promise<string>
  vm: (name: string) => Promise<string>
  copyUri: (what: string) => Promise<string>
  widgetPicker: WidgetPickerService
  startWidgetPicker: () => Promise<import('./widget-picker.ts').WidgetPickerSnapshot>
  cancelWidgetPicker: () => Promise<void>
  invalidateContext: () => void
  dispose: () => void
}

export function createDevToolsService(ports: DevToolsPorts): DevToolsService {
  const cancellation = (): import('./ports.ts').StartCancellation => {
    let cancelled = false
    const listeners = new Set<() => void>()
    return {
      get cancelled() { return cancelled },
      cancel() {
        if (cancelled) return
        cancelled = true
        for (const listener of listeners) listener()
        listeners.clear()
      },
      onCancel(listener) {
        if (cancelled) { listener(); return () => {} }
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  }
  type ToolingRequest = {
    key: string
    generation: number
    cancellation: ReturnType<typeof cancellation>
    request: Promise<Tooling>
    value?: Tooling
    released: boolean
    syncTail?: { state: string; promise: Promise<void> }
    syncAnnounced?: string
    syncPrevious?: DebugSession
    stopping?: Promise<void>
  }
  let tooling: ToolingRequest | null = null
  let toolingGeneration = 0
  let ensureQueue = Promise.resolve()
  let ensureInFlight: Promise<Tooling> | null = null
  type PreviewRequest = {
    key: string
    tooling: Tooling
    request: Promise<Awaited<ReturnType<DevToolsPorts['preview']>>>
    openAttempts: number
    opened: boolean
    released: boolean
    cancellation: ReturnType<typeof cancellation>
  }
  let preview: PreviewRequest | null = null
  let contextGeneration = 0
  let disposed = false
  const widgetPicker = createWidgetPickerService({
    workspace: async () => {
      const ws = await ports.workspace()
      return { id: ws.id, path: ws.path }
    },
    packageName: () => ports.packageName?.() ?? null,
    activeRun: (workspaceId) => ports.currentRun(workspaceId),
    picker: (onSelected) => ports.widgetPicker?.(onSelected) ?? {
      start: async () => { throw new Error('Flutter Inspector widget selection is unavailable.') },
      cancel: async () => {}
    },
    isInside: ports.isInside,
    relativePath: ports.relativePath ?? ((root, file) => file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file),
    onChange: ports.onWidgetPickerChange
  })

  const releaseTooling = (entry: ToolingRequest | null): Promise<void> => {
    if (!entry || entry.released) return entry?.stopping ?? Promise.resolve()
    entry.released = true
    entry.cancellation.cancel()
    if (tooling === entry) {
      tooling = null
      toolingGeneration++
      releasePreview(preview)
    }
    entry.stopping = entry.request.then((value) => { value.stop() }).catch(() => {})
    return entry.stopping
  }

  const ensureTooling = (): Promise<Tooling> => {
    const requestedContext = contextGeneration
    if (ensureInFlight) return ensureInFlight
    const operation = ensureQueue.then(async () => {
      if (disposed) throw new Error('DevTools service is disposed')
      const ws = await ports.workspace()
      if (requestedContext !== contextGeneration) throw new Error('DevTools context changed')
      if (!ws.path) throw new Error('DevTools needs a local workspace')
      const key = `${ws.id}:${ws.path}`
      const currentRequest = tooling
      if (currentRequest && currentRequest.key === key) {
        const current = await currentRequest.request.catch(() => null)
        if (current?.client.open && tooling === currentRequest && !currentRequest.released) return current
        await releaseTooling(currentRequest)
      } else if (currentRequest) {
        await releaseTooling(currentRequest)
      }
      if (disposed) throw new Error('DevTools service is disposed')
      if (tooling && tooling.key === key) return tooling.request
      const generation = ++toolingGeneration
      const request: ToolingRequest = {
        key,
        generation,
        released: false,
        cancellation: cancellation(),
        request: Promise.resolve(undefined as never)
      }
      const started = ports.startTooling({ id: ws.id, root: ws.path, workspaceRoot: ws.workspaceRoot, dart: ws.dart }, request.cancellation)
      request.request = started.then((value) => {
        request.value = value
        return value
      }).catch((error) => {
        if (generation === toolingGeneration && tooling === request) {
          tooling = null
        }
        throw error
      })
      tooling = request
      const value = await request.request
      if (disposed || requestedContext !== contextGeneration || request.released || tooling !== request) {
        await releaseTooling(request)
        throw new Error('DevTools service is disposed or tooling was replaced')
      }
      void syncTooling().catch(() => {})
      return value
    })
    ensureQueue = operation.then(() => undefined, () => undefined)
    ensureInFlight = operation
    void operation.then(() => {
      if (ensureInFlight === operation) ensureInFlight = null
    }, () => {
      if (ensureInFlight === operation) ensureInFlight = null
    })
    return operation
  }

  const syncTooling = async () => {
    const request = tooling
    const current = request?.value
    // Startup schedules its own initial sync once the Editor is ready.
    if (!request || !current?.client.open) return
    const isCurrent = () => !disposed && !request.released && tooling === request && current.client.open
    // Snapshot before waiting: a Stop between two Runs must not be coalesced away.
    const deviceId = ports.currentDevice()
    const sessions = ports.debugSessions(current.workspaceId)
    const state = JSON.stringify({ d: deviceId, s: sessions })
    const tail = request.syncTail
    if (tail?.state === state) return tail.promise
    if (!tail && request.syncAnnounced === state) return
    const operation = (tail?.promise ?? Promise.resolve()).then(async () => {
      if (!isCurrent() || state === request.syncAnnounced) return
      const ws = await ports.workspace()
      if (!isCurrent() || current.workspaceId !== ws.id || current.root !== ws.path) return
      const previous = request.syncPrevious
      await current.sync(deviceId, sessions, previous, isCurrent)
      if (!isCurrent()) return
      request.syncAnnounced = state
      request.syncPrevious = sessions[0]
    }).catch(() => {
      // DTD is an optional observer and must not break Run lifecycle.
    }).finally(() => {
      if (request.syncTail?.promise === operation) request.syncTail = undefined
    })
    request.syncTail = { state, promise: operation }
    return operation
  }

  const releasePreview = (entry: PreviewRequest | null) => {
    if (!entry || entry.released) return
    entry.released = true
    entry.cancellation.cancel()
    if (preview === entry) preview = null
    void entry.request.then((value) => value.stop()).catch(() => {})
  }

  const currentTooling = (value: Tooling) => {
    const entry = tooling
    return Boolean(entry && !entry.released && entry.value === value && value.client.open)
  }
  const sameRun = (left: DevToolsRun | null, right: DevToolsRun | null) => Boolean(
    left && right && (left === right || (left.runId && right.runId ? left.runId === right.runId : left.historyId && right.historyId ? left.historyId === right.historyId : false))
  )

  const widgetPreview = async () => {
    const ws = await ports.workspace()
    if (!ws.path) throw new Error('Widget preview needs a local workspace')
    const t = await ensureTooling()
    if (!currentTooling(t) || t.workspaceId !== ws.id || t.root !== ws.path) throw new Error('Workspace changed while starting Widget Preview')
    const entryTooling = tooling
    if (!entryTooling) throw new Error('DevTools tooling changed while starting Widget Preview')
    const key = `${ws.id}:${ws.path}:${entryTooling.generation}`
    if (preview && preview.key !== key) releasePreview(preview)
    const existing = preview && preview.key === key && preview.tooling === t ? preview : null
    const entry = existing ?? (() => {
      const request: PreviewRequest = {
        key,
        tooling: t,
        request: Promise.resolve(undefined as never),
        openAttempts: 1,
        opened: false,
        released: false,
        cancellation: cancellation()
      }
      request.request = ports.preview({
        workspace: { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter },
        tooling: t,
        cancellation: request.cancellation
      }).catch((error) => {
        if (preview === request) preview = null
        throw error
      })
      preview = request
      return request
    })()
    if (existing) entry.openAttempts++
    const value = await entry.request
    if (entry.released || preview !== entry || disposed || !currentTooling(entry.tooling)) {
      releasePreview(entry)
      throw new Error('Workspace changed while starting Widget Preview')
    }
    if (!value.running) {
      releasePreview(entry)
      return widgetPreview()
    }
    try {
      if (!currentTooling(entry.tooling)) {
        releasePreview(entry)
        throw new Error('DevTools tooling changed while opening Widget Preview')
      }
      await ports.openTab(value.url, { worktree: ws.workspaceRoot, title: 'Flutter Widget Preview' })
      entry.opened = true
      return 'Opened the widget preview'
    } catch (error) {
      if (!entry.opened) {
        entry.openAttempts--
        if (entry.openAttempts === 0) releasePreview(entry)
      }
      throw error
    }
  }

  const invalidateContext = () => {
    if (disposed) return
    widgetPicker.invalidate()
    contextGeneration++
    ensureInFlight = null
    if (tooling) {
      void releaseTooling(tooling)
      return
    }
    toolingGeneration++
    releasePreview(preview)
  }

  return {
    ensureTooling,
    syncTooling,
    widgetPicker,
    startWidgetPicker: widgetPicker.start,
    cancelWidgetPicker: widgetPicker.cancel,
    widgetPreview,
    async openSidebar() {
      const t = await ensureTooling()
      if (!currentTooling(t)) throw new Error('DevTools session changed.')
      const url = ports.pageUrl(t.baseUrl, 'editorSidebar', { ide: true })
      if (!url) throw new Error('DevTools page is unavailable.')
      if (!currentTooling(t)) throw new Error('DevTools session changed.')
      await ports.openTab(url, { split: 'right', worktree: t.workspaceRoot, title: 'Flutter Sidebar' })
      return 'Opened the Flutter sidebar'
    },
    async openDevToolsPage({ page = 'inspector', debugSessionId, requiresDebugSession } = {}, isCurrent = () => true) {
      if (!isCurrent()) throw new Error('Workspace changed')
      if (!/^[A-Za-z0-9_-]+$/.test(page)) throw new Error(`Invalid DevTools page: ${String(page)}`)
      const t = await ensureTooling()
      if (!isCurrent()) throw new Error('Workspace changed')
      const sessions = ports.debugSessions(t.workspaceId)
      if (!isCurrent()) throw new Error('Workspace changed')
      const run = sessions[0]
      if (debugSessionId && debugSessionId !== run?.id) throw new Error('Flutter session changed.')
      const vm = STATIC_DEVTOOLS_PAGES.includes(page as never) ? undefined : run?.vmServiceUri
      if (requiresDebugSession && !vm) throw new Error('Run the app first')
      if (!currentTooling(t)) throw new Error('DevTools session changed.')
      const url = ports.pageUrl(t.baseUrl, page, { vmServiceUri: vm })
      if (!url) throw new Error('DevTools page is unavailable.')
      if (!currentTooling(t) || !isCurrent()) throw new Error('DevTools session changed.')
      await ports.openTab(url, { worktree: t.workspaceRoot, title: pageTitle(page) })
      return `Opened DevTools ${page}`
    },
    async widgetTree() {
      const ws = await ports.workspace()
      const run = ports.currentRun(ws.id)
      const uri = run?.links.vmService
      if (!run || !uri) throw new Error('Nothing is running. Run the app first.')
      if (run.mode === 'release') throw new Error('The widget tree needs a debug or profile run.')
      const tree = await ports.widgetTree(uri)
      const current = await ports.workspace()
      if (current.id !== ws.id || !sameRun(ports.currentRun(ws.id)!, run)) throw new Error('Flutter session changed. Try again.')
      const mark = (node: WidgetTreeNode) => {
        if (node.file) node.inside = typeof ws.path === 'string' && ports.isInside(ws.path, node.file)
        for (const child of node.children) mark(child)
      }
      if (tree.root) mark(tree.root)
      return { workspaceId: ws.id, truncated: tree.truncated, nodes: tree.nodes, root: tree.root }
    },
    async screenshot() {
      const ws = await ports.workspace()
      const run = ports.currentRun(ws.id)
      if (!run?.deviceId || !validDeviceId(run.deviceId) || !run.executable) throw new Error('Run Flutter on a device first.')
      return ports.screenshot(run.executable, run.root, run.deviceId)
    },
    async vm(name) {
      const ws = await ports.workspace()
      const run = ports.currentRun(ws.id)
      const uri = run?.links.vmService
      if (!run || !uri) throw new Error('Nothing is running. Run the app first.')
      if (name === 'dumpWidgets' || name === 'dumpRenderTree') {
        const method = name === 'dumpWidgets' ? 'ext.flutter.debugDumpApp' : 'ext.flutter.debugDumpRenderTree'
        const result = await ports.vm.callExtension(uri, method, {}) as { data?: unknown } | undefined
        if (!sameRun(ports.currentRun(ws.id)!, run)) throw new Error('Flutter session changed.')
        for (const line of String(result?.data ?? '').split(/\r?\n/)) run.log?.(line)
        return 'See Run output'
      }
      if (name === 'inspectWidget') {
        await widgetPicker.start()
        return 'Widget inspection on'
      }
      if (name === 'cancelInspectWidget') {
        await widgetPicker.cancel()
        return 'Widget inspection off'
      }
      return `${name}: ${await ports.vm.toggle(uri, name)}`
    },
    async copyUri(what) {
      const ws = await ports.workspace()
      if (what === 'dtd') {
        const t = await ensureTooling()
        const current = await ports.workspace()
        if (current.id !== ws.id || !currentTooling(t)) throw new Error('DevTools session changed.')
        if (!t.dtdUri) throw new Error('No DTD')
        await ports.copyUri(t.dtdUri)
        return 'URI copied'
      }

      const run = ports.currentRun(ws.id)
      const value = run?.links.vmService
      if (!run || !value) throw new Error('No VM service. Run the app first.')
      const current = await ports.workspace()
      if (current.id !== ws.id || !sameRun(ports.currentRun(ws.id)!, run)) throw new Error('Flutter session changed.')
      await ports.copyUri(value)
      return 'URI copied'
    },
    invalidateContext,
    dispose() {
      if (disposed) return
      disposed = true
      widgetPicker.dispose()
      toolingGeneration++
      releasePreview(preview)
      void releaseTooling(tooling)
    }
  }
}
