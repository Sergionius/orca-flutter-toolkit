import type { PreferencesStore, ProjectDiscovery, WorkspaceHost, WorkspaceManager, PreferencesValue } from './ports.ts'
import type { SelectedDevice } from '../../contracts/devices.ts'

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000\s]/.test(value)

type Options = {
  host: WorkspaceHost
  preferences: PreferencesStore
  discover: ProjectDiscovery
  onChange: () => void
}

export function createWorkspaceManager(options: Options): WorkspaceManager {
  let workspaceId: string | null = null
  let projects: string[] = []
  let projectNames: Record<string, string> = {}
  let discovery: Promise<{ found: string[]; names: Record<string, string> }> | null = null
  const stored = new Map<string, PreferencesValue>()

  const packageName = () => {
    const selected = stored.get(workspaceId ?? '')?.packageName
    return projects.includes(selected ?? '') ? selected ?? undefined : projects[0]
  }

  const manager: WorkspaceManager = {
    get id() { return workspaceId },
    get projects() { return projects },
    get projectNames() { return projectNames },
    snapshotState() {
      const saved = stored.get(workspaceId ?? '')
      return {
        workspaceId,
        projects,
        projectNames,
        packageName: packageName(),
        device: saved?.device ?? null,
        configuration: saved?.configuration ?? null
      }
    },

    async init() {
      const saved = await options.preferences.load()
      for (const [id, value] of Object.entries(saved ?? {})) {
        const item = value as Record<string, unknown>
        const device = item.device as Record<string, unknown> | null | undefined
        stored.set(id, {
          packageName: typeof item.packageName === 'string' ? item.packageName : null,
          device: device && validId(device.id) && typeof device.name === 'string'
            ? { id: device.id, name: device.name } as SelectedDevice : null,
          configuration: typeof item.configuration === 'string' ? item.configuration : null
        })
      }
      const current = (await options.host.context())?.workspaceId ?? null
      manager.focus(current, true)
      await discovery
    },

    focus(id, force = false) {
      if (id === workspaceId && !force) return
      workspaceId = id
      projects = []
      projectNames = {}
      const pending = (async () => {
        if (!id) return { found: [], names: {} }
        const current = await options.host.contextFor(id)
        if (!current.path) return { found: [], names: {} }
        return await options.discover(current.path)
      })().catch(() => ({ found: [], names: {} }))
      discovery = pending
      void pending.then(({ found, names }) => {
        if (pending !== discovery) return
        projects = found
        projectNames = names
        options.onChange()
      })
      options.onChange()
    },

    async context(rescan = false) {
      const current = (await options.host.context())?.workspaceId ?? null
      if (current !== workspaceId || rescan) manager.focus(current, rescan)
      await discovery
    },

    async focusedWorkspace() {
      const current = await options.host.context()
      if (!current?.workspaceId) throw new Error('Focus a workspace first')
      if (current.workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
      await discovery
      if (current.workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
      const base = await options.host.contextFor(current.workspaceId)
      const name = packageName()
      const path = name && base.path ? `${base.path}/${name}` : base.path
      return { ...base, workspaceRoot: base.path, path }
    },

    packageName,
    preference(id = workspaceId) { return stored.get(id ?? '') },
    async remember(id, patch) {
      const value = { packageName: null, device: null, configuration: null, ...stored.get(id), ...patch }
      stored.set(id, value)
      await options.preferences.save(Object.fromEntries(stored))
      options.onChange()
    },
    async selectPackage(name, id, busy) {
      if (id !== workspaceId || !projects.includes(name)) throw new Error('Select a package in the current workspace.')
      if (busy()) throw new Error('Stop Flutter or the build before switching packages.')
      await manager.remember(id, { packageName: name, configuration: null })
    }
  }
  return manager
}
