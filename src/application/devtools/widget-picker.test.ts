import assert from 'node:assert/strict'
import test from 'node:test'
import { createWidgetPickerService } from './widget-picker.ts'
import { createRunLogHistory } from '../../domain/run/logs.ts'
import type { SelectedWidget } from '../../contracts/devtools.ts'

function fixture({ freshRunPerCall = false } = {}) {
  const closeGates: Array<() => void> = []
  const makeRun = (historyId: string) => {
    const closed = new Promise<void>((resolve) => closeGates.push(resolve))
    return {
      root: '/project', mode: 'debug', state: 'running', deviceId: 'phone', links: { vmService: 'http://127.0.0.1:1/' },
      historyId, done: false, closed, history: createRunLogHistory(historyId)
    }
  }
  let currentRun: any = makeRun('run-1')
  let selected: ((widget: SelectedWidget) => void) | undefined
  let starts = 0
  let cancels = 0
  const service = createWidgetPickerService({
    workspace: async () => ({ id: 'workspace', path: '/project' }),
    packageName: () => 'app',
    // Mirrors src/composition.ts: every read rebuilds the run object with the same identity.
    activeRun: () => (freshRunPerCall && currentRun ? { ...currentRun } : currentRun),
    picker: (onSelected) => {
      selected = onSelected
      return { start: async () => { starts++ }, cancel: async () => { cancels++ } }
    },
    isInside: (root, file) => file === root || file.startsWith(`${root}/`),
    relativePath: (root, file) => file.slice(root.length + 1)
  })
  return { service, get selected() { return selected }, currentRun, replace(run: any) { currentRun = run }, makeRun, closeRun: (index = 0) => closeGates[index]?.(), get starts() { return starts }, get cancels() { return cancels } }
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

test('widget picker accepts a selection when activeRun returns a new object for the same run history', async () => {
  const f = fixture({ freshRunPerCall: true })
  const snapshot = await f.service.start()
  assert.equal(snapshot.status, 'waiting')
  f.selected?.(widget)
  assert.equal(f.service.snapshot().status, 'selected')
  assert.equal(f.service.snapshot().widget?.name, 'ElevatedButton')
})

test('widget picker keeps an early selected result instead of overwriting it with waiting', async () => {
  let selectedFn: ((widget: SelectedWidget) => void) | undefined
  let resolveStart: (() => void) | undefined
  const service = createWidgetPickerService({
    workspace: async () => ({ id: 'workspace', path: '/project' }),
    packageName: () => 'app',
    activeRun: () => ({ root: '/project', mode: 'debug', state: 'running', deviceId: 'phone', links: { vmService: 'http://127.0.0.1:1/' }, historyId: 'run-1', done: false, closed: new Promise<void>(() => {}) }),
    picker: (onSelected) => {
      selectedFn = onSelected
      return { start: () => new Promise<void>((resolve) => { resolveStart = resolve }), cancel: async () => {} }
    },
    isInside: (root, file) => file === root || file.startsWith(`${root}/`),
    relativePath: (root, file) => file.slice(root.length + 1)
  })
  const pending = service.start()
  while (!resolveStart) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(service.snapshot().status, 'connecting')
  selectedFn?.(widget)
  assert.equal(service.snapshot().status, 'selected')
  resolveStart!()
  const snapshot = await pending
  assert.equal(snapshot.status, 'selected')
  assert.equal(service.snapshot().status, 'selected')
})

test('widget picker rejects a selection after the run history actually changes', async () => {
  const f = fixture({ freshRunPerCall: true })
  await f.service.start()
  f.replace(f.makeRun('run-2'))
  f.selected?.(widget)
  assert.equal(f.service.snapshot().status, 'waiting')
  assert.equal(f.service.snapshot().widget, null)
})

test('widget picker rejects a selection after the app stops and activeRun returns null', async () => {
  const f = fixture()
  await f.service.start()
  f.replace(null)
  f.selected?.(widget)
  assert.equal(f.service.snapshot().status, 'waiting')
  assert.equal(f.service.snapshot().widget, null)
})

test('widget picker ignores a selection delivered after an explicit cancel', async () => {
  const f = fixture({ freshRunPerCall: true })
  await f.service.start()
  const old = f.selected!
  await f.service.cancel()
  old(widget)
  assert.equal(f.service.snapshot().status, 'idle')
  assert.equal(f.service.snapshot().widget, null)
})

test('widget picker releases its adapter when the bound run closes even if activeRun already returns null', async () => {
  const f = fixture()
  await f.service.start()
  f.replace(null)
  f.closeRun()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(f.cancels, 1)
  assert.equal(f.service.snapshot().status, 'idle')
})

test('a late close of the previous run does not cancel a newer selection', async () => {
  const f = fixture()
  await f.service.start()
  await f.service.cancel()
  f.replace(f.makeRun('run-2'))
  await f.service.start()
  assert.equal(f.service.snapshot().status, 'waiting')
  f.closeRun(0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(f.service.snapshot().status, 'waiting')
  assert.equal(f.cancels, 1)
})
