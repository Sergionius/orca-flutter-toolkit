import assert from 'node:assert/strict'
import test from 'node:test'
import { createWidgetPickerService } from './widget-picker.ts'
import { createRunLogHistory } from '../../domain/run/logs.ts'
import type { SelectedWidget } from '../../contracts/devtools.ts'

function fixture() {
  let currentRun: any = {
    root: '/project', mode: 'debug', state: 'running', deviceId: 'phone', links: { vmService: 'http://127.0.0.1:1/' },
    historyId: 'run-1', done: false, closed: new Promise<void>(() => {}), history: createRunLogHistory('run-1')
  }
  let selected: ((widget: SelectedWidget) => void) | undefined
  let starts = 0
  let cancels = 0
  const service = createWidgetPickerService({
    workspace: async () => ({ id: 'workspace', path: '/project' }),
    packageName: () => 'app',
    activeRun: () => currentRun,
    picker: (onSelected) => {
      selected = onSelected
      return { start: async () => { starts++ }, cancel: async () => { cancels++ } }
    },
    isInside: (root, file) => file === root || file.startsWith(`${root}/`),
    relativePath: (root, file) => file.slice(root.length + 1)
  })
  return { service, get selected() { return selected }, currentRun, replace(run: any) { currentRun = run }, get starts() { return starts }, get cancels() { return cancels } }
}

const widget: SelectedWidget = {
  name: 'ElevatedButton',
  source: { file: '/project/lib/main.dart', line: 42, column: 7 },
  parents: [{ name: 'Column', source: { file: '/outside.dart', line: 1, column: 1 } }]
}

test('widget picker binds a selected widget to workspace, package and run history', async () => {
  const f = fixture()
  const snapshot = await f.service.start()
  assert.equal(snapshot.status, 'waiting')
  assert.deepEqual(snapshot.context, { workspaceId: 'workspace', packageName: 'app', runId: 'run-1' })
  f.selected?.(widget)
  assert.equal(f.service.snapshot().status, 'selected')
  assert.deepEqual(f.service.snapshot().widget?.source, { file: 'lib/main.dart', line: 42, column: 7 })
  assert.equal(f.service.snapshot().widget?.parents[0].source, null)
  assert.equal(f.starts, 1)
  await f.service.cancel()
  assert.equal(f.service.snapshot().status, 'idle')
  assert.equal(f.cancels, 1)
})

test('widget picker refuses non-debug or missing VM runs without touching the adapter', async () => {
  const f = fixture()
  f.replace({ ...f.currentRun, mode: 'profile' })
  await assert.rejects(f.service.start(), /active Debug Run/)
  assert.equal(f.starts, 0)
  f.replace(null)
  await assert.rejects(f.service.start(), /active Debug Run/)
  assert.equal(f.starts, 0)
})

test('widget picker invalidation cancels a stale connection and ignores a replaced run', async () => {
  const f = fixture()
  await f.service.start()
  const old = f.selected!
  f.replace({ ...f.currentRun, historyId: 'run-2' })
  f.service.invalidate()
  await new Promise((resolve) => setImmediate(resolve))
  old(widget)
  assert.equal(f.service.snapshot().status, 'idle')
  assert.equal(f.cancels, 1)
})
