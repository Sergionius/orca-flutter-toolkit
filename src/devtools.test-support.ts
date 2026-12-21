import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { DtdClientPort, StartTooling, ToolingSession } from './adapters/devtools/dtd.ts'
import type { StartPreview } from './adapters/devtools/preview.ts'
import type { DevToolsOptions } from './composition.ts'

type Handler = (params: Record<string, unknown>) => unknown

type FakeChild = EventEmitter & {
  pid: number
  stdout: PassThrough
  stderr: PassThrough
  exitCode: number | null
  killed: boolean
}

export type FakeDtdClient = DtdClientPort & {
  handlers: Map<string, Handler>
  events: Array<{ kind: string; data: Record<string, unknown> }>
  vmRegistrations: Array<{ action: 'register' | 'unregister'; uri: string; name?: string }>
  workspaceRoots: string[][]
  closeCount: number
  operations: string[]
  setOpen: (open: boolean) => void
  delay: (operation: string, gate: Promise<void>) => void
  invoke: (service: string, method: string, params?: Record<string, unknown>) => Promise<unknown>
}

export type DevToolsTestSupport = DevToolsOptions & {
  dtd: FakeDtdClient
  toolingSessions: ToolingSession[]
  previewChildren: FakeChild[]
  toolingStops: number[]
  previewKills: number[]
  operations: string[]
  openedTabs: Array<{ url: string; options: { split?: string; worktree?: string | null; title?: string } }>
  copiedUris: string[]
}

function fakeChild(pid: number): FakeChild {
  return Object.assign(new EventEmitter(), {
    pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null as number | null,
    killed: false
  }) as FakeChild
}

function createFakeDtdClient(): FakeDtdClient {
  let open = true
  const handlers = new Map<string, Handler>()
  const events: Array<{ kind: string; data: Record<string, unknown> }> = []
  const vmRegistrations: Array<{ action: 'register' | 'unregister'; uri: string; name?: string }> = []
  const workspaceRoots: string[][] = []
  const operations: string[] = []
  const delays = new Map<string, Promise<void>>()
  let closeCount = 0
  return {
    get open() { return open },
    handlers,
    events,
    vmRegistrations,
    workspaceRoots,
    operations,
    get closeCount() { return closeCount },
    setOpen(value) { open = value },
    delay(operation, gate) { delays.set(operation, gate) },
    async registerService(service, method, handler) { await delays.get('registerService'); handlers.set(`${service}.${method}`, handler); operations.push(`registerService:${service}.${method}`) },
    async setWorkspaceRoots(roots) { await delays.get('setWorkspaceRoots'); workspaceRoots.push(roots); operations.push('setWorkspaceRoots'); return { type: 'Success' } },
    postEvent(kind, data = {}) { events.push({ kind, data }); operations.push(`event:${kind}`) },
    async registerVmService(uri, name) { await delays.get('registerVmService'); vmRegistrations.push({ action: 'register', uri, name }); operations.push(`registerVm:${uri}`); return { type: 'Success' } },
    async unregisterVmService(uri) { await delays.get('unregisterVmService'); vmRegistrations.push({ action: 'unregister', uri }); operations.push(`unregisterVm:${uri}`); return { type: 'Success' } },
    close() { closeCount++; open = false; operations.push('dtd:close') },
    async invoke(service, method, params = {}) {
      const handler = handlers.get(`${service}.${method}`)
      if (!handler) throw new Error(`Missing fake DTD handler: ${service}.${method}`)
      return await handler(params)
    }
  }
}

export function createDevToolsTestSupport(): DevToolsTestSupport {
  const dtd = createFakeDtdClient()
  const toolingSessions: ToolingSession[] = []
  const previewChildren: FakeChild[] = []
  const toolingStops: number[] = []
  const previewKills: number[] = []
  const operations: string[] = []
  const openedTabs: DevToolsTestSupport['openedTabs'] = []
  const copiedUris: string[] = []
  const startTooling: StartTooling = async ({ cancellation }) => {
    if (cancellation?.cancelled) throw new Error('DevTools startup cancelled')
    const index = toolingSessions.length
    const session: ToolingSession = {
      client: dtd,
      dtd: { uri: 'ws://127.0.0.1:4040/dtd', secret: 'test-secret' },
      baseUrl: 'http://127.0.0.1:4041/',
      pids: [7000 + index, 7100 + index],
      stop: () => { toolingStops.push(index); operations.push(`tooling:stop:${index}`); dtd.close() }
    }
    toolingSessions.push(session)
    return session
  }
  const startPreview: StartPreview = async (_flutter, cwd, _dtdUri, _devToolsUrl) => {
    const child = fakeChild(7200 + previewChildren.length)
    previewChildren.push(child)
    return { child: child as never as ChildProcessWithoutNullStreams, url: 'http://127.0.0.1:4042/', root: cwd }
  }
  return {
    dtd,
    toolingSessions,
    previewChildren,
    toolingStops,
    previewKills,
    operations,
    openedTabs,
    copiedUris,
    startTooling,
    startPreview,
    killPreview(pid) { if (typeof pid === 'number') { previewKills.push(pid); operations.push(`preview:stop:${pid}`) } },
    async openTab(url, options) { openedTabs.push({ url, options }); operations.push(`tab:${url}`) },
    async copyUri(value) { copiedUris.push(value) }
  }
}
