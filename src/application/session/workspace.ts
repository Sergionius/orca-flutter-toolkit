import type { PreferencesStore, ProjectDiscovery, WorkspaceHost, WorkspaceManager, PreferencesValue, WorkspaceContextChange } from './ports.ts'
import type { SelectedDevice } from '../../contracts/devices.ts'

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000\s]/.test(value)

type Options = {
  host: WorkspaceHost
  preferences: PreferencesStore
  discover: ProjectDiscovery
  onChange: () => void
  onContextChange?: (change: WorkspaceContextChange) => void
}

export function createWorkspaceManager(options: Options): WorkspaceManager {
  let workspaceId: string | null = null
  let projects: string[] = []
  let projectNames: Record<string, string> = {}
  let discovery: Promise<{ found: string[]; names: Record<string, string> }> | null = null
  // A new focus/rescan or a package selection makes older in-flight context requests stale.
  let focusGeneration = 0
  let contextGeneration = 0
  let announcedContext: { workspaceId: string | null; packageName: string | undefined } = { workspaceId: null, packageName: undefined }
  const stored = new Map<string, PreferencesValue>()

  const packageFrom = (id: string | null, found: string[]) => {
    const selected = stored.get(id ?? '')?.packageName
    return found.includes(selected ?? '') ? selected ?? undefined : found[0]
  }
  const packageName = () => packageFrom(workspaceId, projects)
  const notifyContextChange = () => {
    const next = { workspaceId, packageName: packageName() }
    if (next.workspaceId === announcedContext.workspaceId && next.packageName === announcedContext.packageName) return
    announcedContext = next
    options.onContextChange?.({ ...next, focusGeneration, contextGeneration })
  }

  const manager: WorkspaceManager = {
    get id() { return workspaceId },
    get projects() { return projects },
    get projectNames() { return projectNames },
    snapshotState() {
      const saved = stored.get(workspaceId ?? '')
      return {
        workspaceId,
        projects: [...projects],
        projectNames: { ...projectNames },
        packageName: packageName(),
        device: saved?.device ?? null,
        configuration: saved?.configuration ?? null
      }
    },

    async init() {
      const generation = focusGeneration
      const saved = await options.preferences.load()
      for (const [id, value] of Object.entries(saved ?? {})) {
        if (stored.has(id)) continue
        const item = value as Record<string, unknown>
        const device = item.device as Record<string, unknown> | null | undefined
        const loaded: PreferencesValue = {
          packageName: typeof item.packageName === 'string' ? item.packageName : null,
          device: device && validId(device.id) && typeof device.name === 'string'
            ? { id: device.id, name: device.name } as SelectedDevice : null,
          configuration: typeof item.configuration === 'string' ? item.configuration : null
        }
        stored.set(id, loaded)
        if (id === workspaceId && loaded.packageName) contextGeneration += 1
      }
      if (generation !== focusGeneration) {
        await discovery
        return
      }
      const current = (await options.host.context())?.workspaceId ?? null
      if (generation !== focusGeneration) {
        await discovery
        return
      }
      manager.focus(current, true)
      await discovery
    },

    focus(id, force = false) {
      if (id === workspaceId && !force) return
      focusGeneration += 1
      contextGeneration += 1
      const generation = focusGeneration
      const workspaceChanged = id !== workspaceId
      workspaceId = id
      projects = []
      projectNames = {}
      if (workspaceChanged) notifyContextChange()
      const pending = (async () => {
        if (!id) return { found: [], names: {} }
        const current = await options.host.contextFor(id)
        if (generation !== focusGeneration) return { found: [], names: {} }
        if (!current.path) return { found: [], names: {} }
        const result = await options.discover(current.path)
        if (generation !== focusGeneration) return { found: [], names: {} }
        return result
      })().catch(() => ({ found: [], names: {} }))
      discovery = pending
      void pending.then(({ found, names }) => {
        if (pending !== discovery || generation !== focusGeneration) return
        projects = found
        projectNames = names
        notifyContextChange()
        options.onChange()
      })
      options.onChange()
    },

    async context(rescan = false) {
      const generation = focusGeneration
      const current = (await options.host.context())?.workspaceId ?? null
      if (generation !== focusGeneration) {
        await discovery
        return
      }
      if (current !== workspaceId || rescan) manager.focus(current, rescan)
      await discovery
    },

    async focusedWorkspace() {
      const generation = contextGeneration
      const current = await options.host.context()
      if (!current?.workspaceId) throw new Error('Focus a workspace first')
      if (generation !== contextGeneration || current.workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
      const pending = discovery
      const discovered = pending ? await pending : { found: [], names: {} }
      if (generation !== contextGeneration || current.workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
      const base = await options.host.contextFor(current.workspaceId)
      if (generation !== contextGeneration || current.workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
      const name = packageFrom(current.workspaceId, discovered.found)
      const path = name && base.path ? `${base.path}/${name}` : base.path
      return { ...base, workspaceRoot: base.path, path }
    },

    packageName,
    preference(id = workspaceId) { return stored.get(id ?? '') },
    async remember(id, patch) {
      const previousPackage = stored.get(id)?.packageName ?? null
      const value = { packageName: null, device: null, configuration: null, ...stored.get(id), ...patch }
      if (id === workspaceId && (value.packageName ?? null) !== previousPackage) {
        contextGeneration += 1
      }
      stored.set(id, value)
      if (id === workspaceId) notifyContextChange()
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
