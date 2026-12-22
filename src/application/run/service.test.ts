import assert from 'node:assert/strict'
import test from 'node:test'
import { createActivityCoordinator } from '../session/activity.ts'
import { createRunLogHistory } from '../../domain/run/logs.ts'
import { createRunService } from './service.ts'

function fakeRun() {
  let done = false
  const history = createRunLogHistory('test-run')
  return {
    root: '/project', mode: 'debug', state: 'starting', progress: '', error: '', get logs() { return history.logs }, history, title: 'Run', deviceId: 'phone', device: 'Phone', appId: null,
    started: false, supportsRestart: true, done, links: {}, closed: new Promise<void>(() => {}),
    start() {}, stop: async () => {}, restart: async () => 'Hot reload complete', signal() {}
  }
}

function service() {
  let id = 'A'; const runs = []
  const run = fakeRun()
  const result = createRunService({
    workspace: { id: () => id, current: async () => ({ id, path: '/project', workspaceRoot: '/project', mode: 'debug', sdkPath: '', flutter: 'flutter', dart: 'dart' }), packageName: () => '.', preference: () => ({ configuration: null, device: null }), remember: async () => {}, isCurrent: async (value) => value === id },
    configurations: () => [], prepare: () => ({ cwd: '/project', deviceId: 'phone', mode: 'debug' }), platformExists: () => true, isInside: (_root, path) => path.startsWith('/project/'), refreshMode: () => 'reload', createRun: () => { runs.push(run); return run }, activities: createActivityCoordinator(), onChange: () => {}
  })
  return { result, runs }
}

test('Run service reserves before preparation and remembers the run kind', async () => {
  const { result, runs } = service()
  await result.startRun('runProfile')
  assert.equal(runs.length, 1)
  assert.equal(result.lastKind('A'), 'runProfile')
  assert.equal(result.output('A'), runs[0])
})

test('Run control rejects a stale registration before touching the process', async () => {
  const { result, runs } = service()
  await result.startRun()
  let restarts = 0
  runs[0].restart = async () => { restarts++; return 'restarted' }
  await assert.rejects(() => result.control('restart', 'A', { run: runs[0], isCurrent: () => false }), /Flutter session changed/)
  assert.equal(restarts, 0)
})

test('Run control forwards restart and returns the machine confirmation', async () => {
  const { result, runs } = service()
  await result.startRun()
  let restarts = 0
  runs[0].restart = async (fullRestart, reason) => {
    restarts++
    assert.equal(fullRestart, true)
    assert.equal(reason, undefined)
    return 'Hot restart complete'
  }
  assert.equal(await result.control('restart', 'A'), 'Hot restart complete')
  assert.equal(restarts, 1)
})

test('Run service keeps reload bound to the original process and root', async () => {
  const { result, runs } = service()
  await result.startRun()
  const reload = result.reloadForSave({ workspaceId: 'A', path: '/project/lib/main.dart' })
  assert.ok(reload)
  assert.equal(result.reloadForSave({ workspaceId: 'B', path: '/project/lib/main.dart' }), null)
  assert.equal(result.reloadForSave({ workspaceId: 'A', path: '/outside.dart' }), null)
  assert.equal(runs.length, 1)
})
