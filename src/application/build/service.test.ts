import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBuildService } from './service.ts'
import { createActivityCoordinator } from '../session/activity.ts'
import type { BuildSnapshot } from '../../contracts/build.ts'

type FakeBuild = {
  state: 'building' | 'success' | 'failed' | 'cancelled' | 'cancelling'
  snapshot: () => BuildSnapshot
  cancel: () => void
  finished: Promise<BuildSnapshot>
  start: () => void
  resolve: (value: BuildSnapshot) => void
  reject: (error: Error) => void
}

function fakeBuild(target: string, mode: string): FakeBuild {
  let resolve!: (value: BuildSnapshot) => void
  let reject!: (error: Error) => void
  const build: FakeBuild = {
    state: 'building',
    snapshot: () => ({ target, mode, state: build.state, logs: [], directory: build.state === 'success' ? `/workspace/build/${target}` : null }),
    cancel: () => { build.state = 'cancelled'; build.resolve(build.snapshot()) },
    finished: new Promise<BuildSnapshot>((ok, fail) => { resolve = ok; reject = fail }),
    start: () => {},
    resolve: (value) => resolve(value),
    reject: (error) => reject(error)
  }
  return build
}

function fixture() {
  let current = 'A'
  let selectedConfiguration: string | null = null
  const builds = new Map<string, FakeBuild>()
  const history = new Map<string, any[]>()
  const activities = createActivityCoordinator()
  const service = createBuildService({
    workspace: {
      current: async () => ({ id: current, path: `/workspace/${current}`, mode: 'auto', sdkPath: '' }),
      packageName: () => '.',
      configuration: () => selectedConfiguration,
      launchConfigurations: () => [{ name: 'Release', args: ['--flavor', 'release'] }],
      isCurrent: async (id) => id === current
    },
    prepare: { prepare: (input) => ({ ...input, file: 'flutter', argv: [], env: {}, preCommand: undefined, preCwd: input.workspace.path, cwd: input.workspace.path, attach: false, deviceId: undefined, directory: `build/${input.target}`, artifactPath: `/workspace/${input.workspace.id}/build/${input.target}` } as any) },
    execute: { start: (plan) => { const build = fakeBuild(plan.target, plan.mode); builds.set(plan.cwd.split('/').pop()!, build); return build } },
    history: {
      load: async (id) => history.get(id) ?? [],
      save: async (id, value) => { history.set(id, value) }
    },
    directory: { open: async () => 'Opened build directory.' },
    activities,
    platform: 'darwin',
    onChange: () => {}
  })
  return { service, builds, history, activities, focus: (id: string) => { current = id }, selectConfiguration: (name: string | null) => { selectedConfiguration = name } }
}

async function finish(fixture: ReturnType<typeof fixture>, workspace: string, state: 'success' | 'failed' = 'success') {
  const build = fixture.builds.get(workspace)!
  build.state = state
  if (state === 'success') build.resolve(build.snapshot())
  else build.reject(new Error('failed'))
  await new Promise((resolve) => setImmediate(resolve))
}

test('Build service keeps successful history and exposes the active snapshot', async () => {
  const f = fixture()
  const initial = await f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null })
  assert.equal(initial.state, 'building')
  assert.equal(f.service.snapshot('A')?.state, 'building')
  await finish(f, 'A')
  assert.equal((await f.service.options()).history.length, 1)
  assert.equal((await f.service.options()).history[0].packageName, '.')
})

test('Build service distinguishes default, existing and removed launch configurations', async () => {
  const f = fixture()
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null })
  await finish(f, 'A')
  f.selectConfiguration('Release')
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'aab', mode: 'release', configuration: 'Release' })
  assert.equal(f.service.snapshot('A')?.state, 'building')
  await finish(f, 'A')
  f.selectConfiguration('Removed')
  await assert.rejects(() => f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: 'Removed' }), /existing launch configuration/)
})

test('Build service releases reservations after failure and cancellation', async () => {
  const f = fixture()
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null })
  await finish(f, 'A', 'failed')
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'aab', mode: 'release', configuration: null })
  const cancelled = f.service.cancel('A')
  assert.equal(cancelled.state, 'cancelled')
})

test('Build service rejects Run conflicts, switches focus safely and builds workspaces in parallel', async () => {
  const f = fixture()
  const run = f.activities.reserve('A', 'run')
  await assert.rejects(f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null }), /current run or build/)
  run.release()
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null })
  f.focus('B')
  await f.service.start({ workspaceId: 'B', packageName: '.', target: 'web', mode: 'release', configuration: null })
  assert.equal(f.service.snapshot('A')?.state, 'building')
  assert.equal(f.service.snapshot('B')?.state, 'building')
  await finish(f, 'A')
  await finish(f, 'B')
  assert.equal((await f.service.options()).workspaceId, 'B')
})

test('Build directory opening rechecks the focused workspace', async () => {
  const f = fixture()
  await f.service.start({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug', configuration: null })
  await finish(f, 'A')
  assert.equal(await f.service.openDirectory({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug' }), 'Opened build directory.')
  f.focus('B')
  await assert.rejects(f.service.openDirectory({ workspaceId: 'A', packageName: '.', target: 'apk', mode: 'debug' }), /Project changed/)
})
