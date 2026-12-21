import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkspaceManager } from './workspace.ts'
import type { PreferencesStore, ProjectDiscovery, WorkspaceContext, WorkspaceContextChange, WorkspaceHost, WorkspaceManager } from './ports.ts'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

type Discovery = { found: string[]; names: Record<string, string> }
type HarnessOptions = {
  focus?: string | null
  paths?: Record<string, string | null>
  projects?: Record<string, string[]>
  saved?: Record<string, unknown>
  contextDeferred?: boolean
  preferencesDeferred?: boolean
}

function workspaceContext(id: string, path: string | null): WorkspaceContext {
  return { id, path, mode: 'flutter', sdkPath: '', flutter: 'flutter', dart: 'dart' }
}

function harness(options: HarnessOptions = {}) {
  const paths: Record<string, string | null> = { A: '/workspaces/A', B: '/workspaces/B', ...options.paths }
  const projects: Record<string, string[]> = { '/workspaces/A': ['.'], '/workspaces/B': ['.'], ...options.projects }
  const contextGates = new Map<string, Deferred<WorkspaceContext>[]>()
  const discoverGates = new Map<string, Deferred<Discovery>[]>()
  const contextCalls: string[] = []
  const discoverCalls: string[] = []
  const savedValues: Record<string, unknown>[] = []
  const changes: number[] = []
  const contextChanges: WorkspaceContextChange[] = []
  let focus: string | null = options.focus !== undefined ? options.focus : 'A'
  let pendingContext: Deferred<{ workspaceId?: string | null } | null> | null = options.contextDeferred ? deferred() : null
  let pendingPreferences: Deferred<Record<string, unknown> | null | undefined> | null = options.preferencesDeferred ? deferred() : null
  let pendingSave: Deferred<void> | null = null

  const host: WorkspaceHost = {
    async context() {
      if (pendingContext) {
        const gate = pendingContext
        pendingContext = null
        return await gate.promise
      }
      return { workspaceId: focus }
    },
    async list() {
      return Object.entries(paths).map(([id, path]) => ({ id, hostId: 'local', path }))
    },
    contextFor(id: string) {
      contextCalls.push(id)
      const gate = contextGates.get(id)?.shift()
      if (gate) return gate.promise
      return Promise.resolve(workspaceContext(id, paths[id] ?? null))
    }
  }
  const preferences: PreferencesStore = {
    async load() {
      if (pendingPreferences) {
        const gate = pendingPreferences
        pendingPreferences = null
        return await gate.promise
      }
      return options.saved ?? null
    },
    async save(value) {
      if (pendingSave) {
        const gate = pendingSave
        pendingSave = null
        await gate.promise
      }
      savedValues.push(value as Record<string, unknown>)
    }
  }
  const discover: ProjectDiscovery = (root) => {
    discoverCalls.push(root)
    const gate = discoverGates.get(root)?.shift()
    if (gate) return gate.promise
    return Promise.resolve({ found: [...(projects[root] ?? [])], names: {} })
  }
  const manager: WorkspaceManager = createWorkspaceManager({
    host,
    preferences,
    discover,
    onChange: () => { changes.push(changes.length + 1) },
    onContextChange: (change) => { contextChanges.push(change) }
  })
  return {
    manager,
    paths,
    projects,
    contextCalls,
    discoverCalls,
    savedValues,
    changes,
    contextChanges,
    setFocus(id: string | null) { focus = id },
    deferContextFor(id: string) {
      const gate = deferred<WorkspaceContext>()
      const list = contextGates.get(id) ?? []
      list.push(gate)
      contextGates.set(id, list)
      return gate
    },
    deferContext() {
      pendingContext = deferred<{ workspaceId?: string | null } | null>()
      return pendingContext
    },
    deferPreferences() {
      pendingPreferences = deferred<Record<string, unknown> | null | undefined>()
      return pendingPreferences
    },
    deferSave() {
      pendingSave = deferred<void>()
      return pendingSave
    }
  }
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

test('switching A to B while contextFor(A) is pending never combines A path with B package', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['web'] },
    saved: { B: { packageName: 'web' } }
  })
  await h.manager.init()
  assert.equal(h.manager.id, 'A')
  assert.deepEqual(h.manager.projects, ['.'])

  const pendingContext = h.deferContextFor('A')
  const request = h.manager.focusedWorkspace()
  await flush()
  assert.equal(h.contextCalls.at(-1), 'A')

  h.setFocus('B')
  h.manager.focus('B')
  await flush()
  assert.equal(h.manager.id, 'B')
  assert.deepEqual(h.manager.projects, ['web'])

  pendingContext.resolve(workspaceContext('A', '/workspaces/A'))
  await assert.rejects(request, /Workspace changed/)
  const current = await h.manager.focusedWorkspace()
  assert.equal(current.id, 'B')
  assert.equal(current.workspaceRoot, '/workspaces/B')
  assert.equal(current.path, '/workspaces/B/web')
})

test('reopening the same workspace creates a new context generation', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['.'] }
  })
  const firstA = h.deferContextFor('A')
  h.manager.focus('A')
  const stale = h.manager.focusedWorkspace()
  await flush()
  assert.equal(h.manager.id, 'A')
  assert.equal(h.contextCalls.at(-1), 'A')

  h.setFocus('B')
  h.manager.focus('B')
  await flush()
  assert.equal(h.manager.id, 'B')

  h.paths.A = '/workspaces/A-new'
  h.projects['/workspaces/A-new'] = ['.']
  const secondA = h.deferContextFor('A')
  h.setFocus('A')
  h.manager.focus('A')
  await flush()
  assert.equal(h.manager.id, 'A')
  assert.equal(h.contextCalls.filter((id) => id === 'A').length, 2)

  firstA.resolve(workspaceContext('A', '/workspaces/A-old'))
  await assert.rejects(stale, /Workspace changed/)
  assert.equal(h.discoverCalls.includes('/workspaces/A-old'), false)
  assert.deepEqual(h.manager.projects, [])

  secondA.resolve(workspaceContext('A', '/workspaces/A-new'))
  await flush()
  assert.deepEqual(h.manager.projects, ['.'])
  assert.ok(h.discoverCalls.includes('/workspaces/A-new'))
  const current = await h.manager.focusedWorkspace()
  assert.equal(current.id, 'A')
  assert.equal(current.workspaceRoot, '/workspaces/A-new')
  assert.equal(current.path, '/workspaces/A-new/.')
})

test('rescan during an unfinished request invalidates the stale result', async () => {
  const h = harness({ paths: { A: '/workspaces/A' }, projects: { '/workspaces/A': ['.'] } })
  await h.manager.init()
  assert.equal(h.manager.id, 'A')
  assert.deepEqual(h.manager.projects, ['.'])

  const pendingContext = h.deferContextFor('A')
  const request = h.manager.focusedWorkspace()
  await flush()
  assert.equal(h.contextCalls.at(-1), 'A')

  h.projects['/workspaces/A'] = ['.', 'app']
  await h.manager.context(true)
  assert.deepEqual(h.manager.projects, ['.', 'app'])

  pendingContext.resolve(workspaceContext('A', '/workspaces/A'))
  await assert.rejects(request, /Workspace changed/)
})

test('overlapping rescans keep only the newest discovery result', async () => {
  const h = harness({ paths: { A: '/workspaces/A' }, projects: { '/workspaces/A': ['.'] } })
  await h.manager.init()
  assert.deepEqual(h.manager.projects, ['.'])

  const firstContext = h.deferContextFor('A')
  const firstRescan = h.manager.context(true)
  await flush()
  assert.deepEqual(h.manager.projects, [])

  h.projects['/workspaces/A'] = ['.', 'newer']
  const secondContext = h.deferContextFor('A')
  const secondRescan = h.manager.context(true)
  await flush()
  assert.deepEqual(h.manager.projects, [])

  firstContext.resolve(workspaceContext('A', '/workspaces/A'))
  await firstRescan
  assert.deepEqual(h.manager.projects, [])

  secondContext.resolve(workspaceContext('A', '/workspaces/A'))
  await secondRescan
  assert.deepEqual(h.manager.projects, ['.', 'newer'])
})

test('package selection during an unfinished request invalidates it and the next request uses the new package', async () => {
  const h = harness({
    paths: { A: '/workspaces/A' },
    projects: { '/workspaces/A': ['.', 'app'] },
    saved: { A: { packageName: '.' } }
  })
  await h.manager.init()
  assert.equal(h.manager.packageName(), '.')

  const pendingContext = h.deferContextFor('A')
  const request = h.manager.focusedWorkspace()
  await flush()
  assert.equal(h.contextCalls.at(-1), 'A')

  await h.manager.selectPackage('app', 'A', () => false)
  assert.equal(h.manager.packageName(), 'app')
  pendingContext.resolve(workspaceContext('A', '/workspaces/A'))
  await assert.rejects(request, /Workspace changed/)

  const current = await h.manager.focusedWorkspace()
  assert.equal(current.id, 'A')
  assert.equal(current.workspaceRoot, '/workspaces/A')
  assert.equal(current.path, '/workspaces/A/app')
})

test('late context and init results do not restore the previous workspace focus', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['web'] },
    saved: { B: { packageName: 'web' } }
  })
  await h.manager.init()
  assert.equal(h.manager.id, 'A')

  const pendingContext = h.deferContext()
  const context = h.manager.context()
  await flush()
  h.setFocus('B')
  h.manager.focus('B')
  await flush()
  assert.equal(h.manager.id, 'B')
  const callsForA = h.contextCalls.filter((id) => id === 'A').length
  pendingContext.resolve({ workspaceId: 'A' })
  await context
  assert.equal(h.manager.id, 'B')
  assert.equal(h.contextCalls.filter((id) => id === 'A').length, callsForA)
  assert.deepEqual(h.manager.projects, ['web'])

  const loading = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['web'] },
    saved: { B: { packageName: 'web' } }
  })
  const preferences = loading.deferPreferences()
  const initializing = loading.manager.init()
  await flush()
  loading.setFocus('B')
  loading.manager.focus('B')
  await flush()
  assert.equal(loading.manager.id, 'B')
  assert.deepEqual(loading.manager.projects, ['web'])
  const loadingCallsForA = loading.contextCalls.filter((id) => id === 'A').length
  preferences.resolve({ B: { packageName: 'web' } })
  await initializing
  assert.equal(loading.manager.id, 'B')
  assert.equal(loading.contextCalls.filter((id) => id === 'A').length, loadingCallsForA)
  assert.equal(loading.manager.preference('B')?.packageName, 'web')
  assert.deepEqual(loading.manager.projects, ['web'])

  const focused = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['web'] }
  })
  const focusContext = focused.deferContext()
  const initializingFocus = focused.manager.init()
  await flush()
  focused.setFocus('B')
  focused.manager.focus('B')
  await flush()
  assert.equal(focused.manager.id, 'B')
  assert.deepEqual(focused.manager.projects, ['web'])
  focusContext.resolve({ workspaceId: 'A' })
  await initializingFocus
  assert.equal(focused.manager.id, 'B')
  assert.deepEqual(focused.manager.projects, ['web'])
})

test('late init preferences do not overwrite selections made while loading', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.'], '/workspaces/B': ['custom', 'web'] },
    saved: { B: { packageName: 'web' } }
  })
  const preferences = h.deferPreferences()
  const initializing = h.manager.init()
  await flush()
  h.setFocus('B')
  h.manager.focus('B')
  await flush()
  await h.manager.remember('B', { packageName: 'custom' })
  assert.equal(h.manager.packageName(), 'custom')
  preferences.resolve({ B: { packageName: 'web' } })
  await initializing
  assert.equal(h.manager.id, 'B')
  assert.equal(h.manager.preference('B')?.packageName, 'custom')
  assert.equal(h.manager.packageName(), 'custom')
})

test('preferences remain workspace-scoped across focus changes and reinitialization', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.', 'app'], '/workspaces/B': ['web'] },
    saved: {
      A: { packageName: 'app', device: { id: 'a-device', name: 'A device' }, configuration: 'debug' },
      B: { packageName: 'web', device: { id: 'b-device', name: 'B device' }, configuration: 'profile' }
    }
  })
  await h.manager.init()
  assert.deepEqual(h.manager.snapshotState(), {
    workspaceId: 'A', projects: ['.', 'app'], projectNames: {}, packageName: 'app',
    device: { id: 'a-device', name: 'A device' }, configuration: 'debug'
  })

  h.setFocus('B')
  h.manager.focus('B')
  await h.manager.context()
  assert.deepEqual(h.manager.snapshotState(), {
    workspaceId: 'B', projects: ['web'], projectNames: {}, packageName: 'web',
    device: { id: 'b-device', name: 'B device' }, configuration: 'profile'
  })

  h.setFocus('A')
  await h.manager.init()
  assert.deepEqual(h.manager.snapshotState(), {
    workspaceId: 'A', projects: ['.', 'app'], projectNames: {}, packageName: 'app',
    device: { id: 'a-device', name: 'A device' }, configuration: 'debug'
  })
})

test('context changes identify workspace and effective package without preference noise', async () => {
  const h = harness({
    paths: { A: '/workspaces/A', B: '/workspaces/B' },
    projects: { '/workspaces/A': ['.', 'app'], '/workspaces/B': ['web'] },
    saved: { A: { packageName: 'app', device: { id: 'a', name: 'A' }, configuration: 'debug' } }
  })
  await h.manager.init()
  h.contextChanges.length = 0

  h.setFocus('B')
  h.manager.focus('B')
  await h.manager.context()
  h.setFocus('A')
  h.manager.focus('A')
  await h.manager.context()
  h.setFocus(null)
  h.manager.focus(null)
  await h.manager.context()

  assert.deepEqual(h.contextChanges.map(({ workspaceId, packageName }) => ({ workspaceId, packageName })), [
    { workspaceId: 'B', packageName: undefined },
    { workspaceId: 'B', packageName: 'web' },
    { workspaceId: 'A', packageName: undefined },
    { workspaceId: 'A', packageName: 'app' },
    { workspaceId: null, packageName: undefined }
  ])

  const before = h.contextChanges.length
  await h.manager.remember('A', { device: { id: 'new-device', name: 'New device' }, configuration: 'profile' })
  assert.equal(h.contextChanges.length, before)
})

test('package selection and discovery changes notify only the effective context', async () => {
  const h = harness({
    paths: { A: '/workspaces/A' },
    projects: { '/workspaces/A': ['.', 'app'] },
    saved: { A: { packageName: '.' } }
  })
  await h.manager.init()
  h.contextChanges.length = 0

  await h.manager.selectPackage('app', 'A', () => false)
  assert.equal(h.contextChanges.at(-1)?.packageName, 'app')
  const beforeRescan = h.contextChanges.length
  h.projects['/workspaces/A'] = ['.', 'app']
  await h.manager.context(true)
  assert.equal(h.contextChanges.length, beforeRescan)

  h.projects['/workspaces/A'] = ['.']
  await h.manager.context(true)
  assert.equal(h.contextChanges.at(-1)?.packageName, '.')
  assert.equal(h.contextChanges.length, beforeRescan + 1)
})

test('missing focus, deleted workspace and workspace without local path keep existing behavior', async () => {
  const missing = harness({ focus: null, paths: { A: '/workspaces/A' }, projects: { '/workspaces/A': ['.'] } })
  await missing.manager.init()
  assert.equal(missing.manager.id, null)
  assert.deepEqual(missing.manager.projects, [])
  await assert.rejects(missing.manager.focusedWorkspace(), /Focus a workspace first/)
  assert.deepEqual(missing.manager.snapshotState(), {
    workspaceId: null, projects: [], projectNames: {}, packageName: undefined, device: null, configuration: null
  })

  const deleted = harness({ paths: { A: null }, projects: {} })
  await deleted.manager.init()
  assert.equal(deleted.manager.id, 'A')
  assert.deepEqual(deleted.manager.projects, [])
  assert.deepEqual(deleted.discoverCalls, [])
  const gone = await deleted.manager.focusedWorkspace()
  assert.equal(gone.id, 'A')
  assert.equal(gone.path, null)
  assert.equal(gone.workspaceRoot, null)

  const remote = harness({ paths: { A: null }, projects: {} })
  await remote.manager.init()
  const withoutLocalPath = await remote.manager.focusedWorkspace()
  assert.equal(withoutLocalPath.id, 'A')
  assert.equal(withoutLocalPath.path, null)
  assert.equal(withoutLocalPath.workspaceRoot, null)
  assert.equal(withoutLocalPath.mode, 'flutter')
  assert.equal(withoutLocalPath.flutter, 'flutter')
})
