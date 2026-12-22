import type { WidgetTreeSnapshot } from '../../contracts/devtools.ts'
import type { DebugSession } from '../../domain/devtools/debug-session.ts'
import type { DevToolsPorts, PreviewSession, Tooling } from './ports.ts'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

export type FakeWorkspace = {
  id: string
  path: string
  workspaceRoot: string | null
  dart: string
  flutter: string
}

export type FakeTooling = Tooling & { id: string }
export type FakePreview = PreviewSession & { id: string; toolingId: string }

export type DevToolsFixtureOptions = {
  toolingStart?: 'immediate' | 'controlled'
  previewStart?: 'immediate' | 'controlled'
  openTabError?: Error
  pageUrlResult?: string | null
  vmExtensionData?: unknown
}

export type DevToolsFixture = {
  ports: DevToolsPorts
  workspaces: {
    one: FakeWorkspace
    two: FakeWorkspace
    packages: [FakeWorkspace, FakeWorkspace]
  }
  currentWorkspace: () => FakeWorkspace
  setWorkspace: (workspace: FakeWorkspace) => void
  reopenWorkspace: (path?: string) => FakeWorkspace
  toolingStarts: FakeTooling[]
  toolingStops: Map<string, number>
  previewStarts: FakePreview[]
  previewStops: Map<string, number>
  previewToolingIds: Map<string, string>
  tabs: Array<{ url: string; workspace: string | null; options: { split?: string; worktree?: string | null; title?: string } }>
  copiedUris: string[]
  toolingGate: Deferred<FakeTooling> | null
  previewGate: Deferred<FakePreview> | null
  resolveTooling: (tooling: FakeTooling) => void
  rejectTooling: (error?: unknown) => void
  resolvePreview: (preview: FakePreview) => void
  rejectPreview: (error?: unknown) => void
  setClientOpen: (toolingId: string, open: boolean) => void
  setPreviewRunning: (previewId: string, running: boolean) => void
  setOpenTabError: (error?: Error) => void
  setCurrentRun: (run: ReturnType<DevToolsPorts['currentRun']>) => void
  syncCalls: Array<{ toolingId: string; deviceId: string | null; sessions: DebugSession[]; previous?: DebugSession }>
  stopOrder: string[]
  vmCalls: Array<{ uri: string; method: string; params?: Record<string, unknown> }>
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const workspace = (id: string, root: string): FakeWorkspace => ({
  id,
  path: root,
  workspaceRoot: root,
  dart: `${root}/bin/dart`,
  flutter: `${root}/bin/flutter`
})

export function createDevToolsFixture(options: DevToolsFixtureOptions = {}): DevToolsFixture {
  const workspaces = {
    one: workspace('one', '/tmp/devtools-one'),
    two: workspace('two', '/tmp/devtools-two'),
    packages: [workspace('package-one', '/tmp/devtools-one/packages/one'), workspace('package-two', '/tmp/devtools-one/packages/two')] as [FakeWorkspace, FakeWorkspace]
  }
  let current = workspaces.one
  let openTabError = options.openTabError
  let toolingGate: Deferred<FakeTooling> | null = null
  let previewGate: Deferred<FakePreview> | null = null
  const previewGates = new Map<string, Deferred<FakePreview>>()
  let currentRun: ReturnType<DevToolsPorts['currentRun']> = null
  let toolingSequence = 0
  let previewSequence = 0
  const toolingStarts: FakeTooling[] = []
  const toolingStops = new Map<string, number>()
  const previewStarts: FakePreview[] = []
  const previewStops = new Map<string, number>()
  const syncCalls: DevToolsFixture['syncCalls'] = []
  const previewToolingIds = new Map<string, string>()
  const tabs: DevToolsFixture['tabs'] = []
  const copiedUris: string[] = []
  const stopOrder: string[] = []
  const vmCalls: DevToolsFixture['vmCalls'] = []

  const toolingById = new Map<string, FakeTooling>()
  const previewById = new Map<string, FakePreview>()
  const previewRunning = new Map<string, boolean>()

  const startTooling = async (input: { id: string; root: string; workspaceRoot: string | null; dart: string }): Promise<Tooling> => {
    const id = `tooling-${++toolingSequence}`
    let open = true
    const value: FakeTooling = {
      id,
      workspaceId: input.id,
      root: input.root,
      workspaceRoot: input.workspaceRoot,
      baseUrl: `http://127.0.0.1:${toolingSequence}/`,
      dtdUri: `ws://127.0.0.1:${toolingSequence}/dtd`,
      client: {
        get open() { return open },
        postEvent: () => {}
      },
      stop: () => {
        open = false
        stopOrder.push(id)
        toolingStops.set(id, (toolingStops.get(id) ?? 0) + 1)
      },
      sync: async (deviceId, sessions, previous) => {
        syncCalls.push({ toolingId: id, deviceId, sessions, previous })
      }
    }
    toolingStarts.push(value)
    toolingById.set(id, value)
    if (options.toolingStart === 'controlled') {
      const gate = deferred<FakeTooling>()
      toolingGate = gate
      return gate.promise
    }
    return value
  }

  const preview = async (input: { workspace: Pick<FakeWorkspace, 'id' | 'path' | 'workspaceRoot' | 'flutter'>; tooling: Tooling; cancellation: import('./ports.ts').StartCancellation }): Promise<PreviewSession> => {
    const id = `preview-${++previewSequence}`
    let running = true
    const value: FakePreview = {
      id,
      toolingId: (input.tooling as FakeTooling).id,
      url: `http://127.0.0.1:${10000 + previewSequence}/preview`,
      root: input.workspace.path,
      get running() { return running },
      stop: () => {
        if (!previewRunning.get(id)) return
        running = false
        previewRunning.set(id, false)
        stopOrder.push(id)
        previewStops.set(id, (previewStops.get(id) ?? 0) + 1)
      }
    }
    previewStarts.push(value)
    previewRunning.set(id, true)
    previewToolingIds.set(id, value.toolingId)
    previewById.set(id, value)
    if (options.previewStart === 'controlled') {
      const gate = deferred<FakePreview>()
      previewGate = gate
      previewGates.set(id, gate)
      return gate.promise
    }
    return value
  }

  const ports: DevToolsPorts = {
    workspace: async () => current,
    currentDevice: () => null,
    currentRun: () => currentRun,
    debugSessions: () => [],
    startTooling,
    openTab: async (url, tabOptions) => {
      tabs.push({ url, workspace: tabOptions.worktree ?? null, options: tabOptions })
      if (openTabError) throw openTabError
    },
    pageUrl: (base, page) => options.pageUrlResult === undefined ? `${base}${page}` : options.pageUrlResult,
    vm: {
      callExtension: async (uri, method, params) => {
        vmCalls.push({ uri, method, params })
        return { data: options.vmExtensionData ?? '' }
      },
      toggle: async () => '',
      cancelInspect: async () => undefined
    },
    widgetTree: async (): Promise<WidgetTreeSnapshot> => ({ workspaceId: current.id, truncated: false, nodes: 0, root: null }),
    isInside: (root, file) => file === root || file.startsWith(`${root}/`),
    preview,
    screenshot: async () => '',
    copyUri: async (value) => { copiedUris.push(value) }
  }

  return {
    ports,
    workspaces,
    currentWorkspace: () => current,
    setWorkspace: (workspaceValue) => { current = workspaceValue },
    reopenWorkspace: (path = current.path ?? '/tmp/devtools-reopened') => {
      current = workspace(current.id, path)
      return current
    },
    toolingStarts,
    toolingStops,
    previewStarts,
    previewStops,
    previewToolingIds,
    tabs,
    copiedUris,
    get toolingGate() { return toolingGate },
    get previewGate() { return previewGate },
    resolveTooling: (value) => { toolingGate?.resolve(value); toolingGate = null },
    rejectTooling: (error = new Error('tooling failed')) => { toolingGate?.reject(error); toolingGate = null },
    resolvePreview: (value) => {
      previewGates.get(value.id)?.resolve(value)
      previewGates.delete(value.id)
      if (previewGate && !previewGates.size) previewGate = null
    },
    rejectPreview: (error = new Error('preview failed')) => { previewGate?.reject(error); previewGate = null },
    setClientOpen: (id, value) => {
      const resource = toolingById.get(id)
      if (!resource) throw new Error(`Unknown tooling ${id}`)
      let open = value
      Object.defineProperty(resource.client, 'open', { configurable: true, get: () => open })
    },
    setPreviewRunning: (id, value) => {
      const resource = previewById.get(id)
      if (!resource) throw new Error(`Unknown preview ${id}`)
      let running = value
      previewRunning.set(id, value)
      Object.defineProperty(resource, 'running', { configurable: true, get: () => running })
    },
    setOpenTabError: (error) => { openTabError = error },
    setCurrentRun: (run) => { currentRun = run },
    syncCalls,
    stopOrder,
    vmCalls
  }
}

export function createDebugSession(overrides: Partial<DebugSession> = {}): DebugSession {
  return {
    id: 'app',
    name: 'Flutter',
    vmServiceUri: 'ws://127.0.0.1:1/ws',
    vmServiceUriSource: 'http://127.0.0.1:1/',
    flutterMode: 'debug',
    flutterDeviceId: 'phone',
    debuggerType: 'Flutter',
    projectRootPath: '/tmp/devtools-one',
    ...overrides
  }
}
