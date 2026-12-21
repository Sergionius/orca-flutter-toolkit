import { DEVTOOLS_PAGES, STATIC_DEVTOOLS_PAGES, pageTitle } from '../../domain/devtools/pages.ts'
import type { DevToolsPorts, Tooling } from './ports.ts'

export type DevToolsService = {
  ensureTooling: () => Promise<Tooling>
  syncTooling: () => Promise<void>
  openSidebar: () => Promise<string>
  openDevToolsPage: (options?: { page?: string; debugSessionId?: string; requiresDebugSession?: boolean }) => Promise<string>
  widgetPreview: () => Promise<string>
  widgetTree: () => Promise<unknown>
  screenshot: () => Promise<string>
  vm: (name: string) => Promise<string>
  copyUri: (what: string) => Promise<string>
  dispose: () => void
}

export function createDevToolsService(ports: DevToolsPorts): DevToolsService {
  let tooling: Promise<Tooling> | null = null
  let preview: { url: string; root: string; stop: () => void } | null = null
  let announced = ''

  const ensureTooling = async (): Promise<Tooling> => {
    const ws = await ports.workspace()
    if (!ws.path) throw new Error('DevTools needs a local workspace')
    const current = await tooling?.catch(() => null)
    if (current?.workspaceId === ws.id && current.root === ws.path && current.open) return current
    current?.stop(); tooling = null; announced = ''
    tooling = ports.startTooling({ id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, dart: ws.dart }).catch((error) => { tooling = null; throw error })
    const started = await tooling
    await ports.addPids([])
    return started
  }

  const syncTooling = async () => {
    if (!tooling) return
    const current = await tooling.catch(() => null)
    if (!current) return
    const ws = await ports.workspace()
    if (current.workspaceId !== ws.id) return
    const sessions = ports.debugSessions(ws.id)
    const state = JSON.stringify({ d: ports.currentDevice(), s: sessions })
    if (state === announced) return
    announced = state
    await current.sync(ports.currentDevice(), sessions)
  }

  return {
    ensureTooling,
    syncTooling,
    async openSidebar() {
      const t = await ensureTooling()
      await ports.openTab(ports.pageUrl(t.baseUrl, 'editorSidebar', { ide: true }) as string, { split: 'right', worktree: t.workspaceRoot, title: 'Flutter Sidebar' })
      return 'Opened the Flutter sidebar'
    },
    async openDevToolsPage({ page = 'inspector', debugSessionId, requiresDebugSession } = {}) {
      if (!/^[A-Za-z0-9_-]+$/.test(page)) throw new Error(`Invalid DevTools page: ${String(page)}`)
      const t = await ensureTooling()
      const sessions = ports.debugSessions(t.workspaceId) as Array<{ id?: string; vmServiceUri?: string }>
      const run = sessions[0]
      if (debugSessionId && debugSessionId !== run?.id) throw new Error('Flutter session changed.')
      const vm = STATIC_DEVTOOLS_PAGES.includes(page as never) ? undefined : run?.vmServiceUri
      if (requiresDebugSession && !vm) throw new Error('Run the app first')
      await ports.openTab(ports.pageUrl(t.baseUrl, page, { vmServiceUri: vm }) as string, { worktree: t.workspaceRoot, title: pageTitle(page) })
      return `Opened DevTools ${page}`
    },
    async widgetPreview() {
      const ws = await ports.workspace()
      if (preview?.root === ws.path) {
        await ports.openTab(preview.url, { worktree: ws.workspaceRoot, title: 'Flutter Widget Preview' }); return 'Opened the widget preview'
      }
      preview?.stop(); preview = await ports.preview()
      await ports.openTab(preview.url, { worktree: ws.workspaceRoot, title: 'Flutter Widget Preview' })
      return 'Opened the widget preview'
    },
    widgetTree: () => ports.widgetTree(),
    screenshot: () => ports.screenshot(),
    vm: (name) => ports.vm(name),
    async copyUri(what) {
      const t = await ensureTooling()
      const sessions = ports.debugSessions(t.workspaceId) as Array<{ vmServiceUri?: string }>
      const value = what === 'dtd' ? t.dtdUri : sessions[0]?.vmServiceUri
      if (!value) throw new Error(what === 'dtd' ? 'No DTD' : 'No VM service. Run the app first.')
      await ports.copyUri(value); return 'URI copied'
    },
    dispose() { preview?.stop(); preview = null; void tooling?.then((value) => value.stop()).catch(() => {}); tooling = null }
  }
}
