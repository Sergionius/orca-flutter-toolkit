import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { startPreview } from './preview.ts'
import { startTooling } from './dtd.ts'
import { createToolingAdapter } from './tooling.ts'
import { createDevToolsService } from '../../application/devtools/service.ts'
import { createDebugSession, createDevToolsFixture } from '../../application/devtools/devtools.test-support.ts'
import { createDevToolsTestSupport } from '../../devtools.test-support.ts'
import type { EditorRegistration } from '../../application/devtools/editor.ts'
import { createManagedPidStore } from '../storage/managed-pids.ts'

type FakeChild = EventEmitter & {
  pid: number
  stdout: PassThrough
  stderr: PassThrough
  exitCode: number | null
  killed: boolean
}

function fakeChild(pid: number): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.pid = pid
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.exitCode = null
  child.killed = false
  return child
}

function exit(child: FakeChild, code = 0): void {
  child.exitCode = code
  child.emit('exit', code, null)
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

function gate() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}

test('DTD cancellation during PID registration stops once and retains the PID until exit', async () => {
  const fixture = createDevToolsFixture()
  const storage = gate()
  const child = fakeChild(325)
  const killed: Array<number | undefined> = []
  const removed: Array<number | undefined> = []
  fixture.ports.startTooling = createToolingAdapter({
    editor: () => assert.fail(), addPid: () => storage.promise, removePid(pid) { removed.push(pid) },
    startTooling: (input) => startTooling({ ...input, spawn: (() => child) as never, kill: (pid) => killed.push(pid) })
  }).start
  const service = createDevToolsService(fixture.ports)
  const failed = assert.rejects(service.ensureTooling(), /cancelled/)
  await tick()
  service.dispose()
  await tick()
  assert.deepEqual(killed, [325])
  assert.deepEqual(removed, [])
  storage.release()
  await failed
  exit(child)
  assert.deepEqual(removed, [325])
  assert.deepEqual(killed, [325])
})

test('preview observes early exit while PID storage is blocked', async () => {
  const child = fakeChild(321)
  const storage = gate()
  const pending = startPreview('flutter', '/workspace', '', '', {
    spawn: (() => child) as never, kill: () => {}, registerPid: () => storage.promise
  })
  const failed = assert.rejects(pending, /exited with code 1/)
  exit(child, 1)
  await tick()
  storage.release()
  await failed
})

test('disposing ready Preview signals a child only once before exit', async () => {
  const fixture = createDevToolsFixture()
  const child = fakeChild(324)
  let kills = 0
  const kill = () => { kills++ }
  const adapter = createToolingAdapter({
    editor: () => assert.fail(), addPid() {}, removePid() {}, killPreview: kill,
    startPreview: (flutter, cwd, dtd, url, ports) => startPreview(flutter, cwd, dtd, url, {
      ...ports, spawn: (() => child) as never, kill
    })
  })
  fixture.ports.preview = adapter.preview
  const service = createDevToolsService(fixture.ports)
  const opening = service.widgetPreview()
  await tick()
  child.stdout.write('{"event":"widget_preview.started","params":{"url":"http://localhost/"}}\n')
  await opening
  service.dispose()
  service.dispose()
  await tick()
  assert.equal(kills, 1)
  exit(child)
})

function toolingFixture() {
  const fixture = createDevToolsFixture()
  const support = createDevToolsTestSupport()
  fixture.ports.startTooling = createToolingAdapter({
    editor: (ws, isCurrent) => ({ packageRoot: ws.path, isCurrent } as EditorRegistration),
    addPid() {}, removePid() {}, startTooling: support.startTooling
  }).start
  return { ...support, ports: fixture.ports, service: createDevToolsService(fixture.ports) }
}

for (const stage of ['registerService', 'setWorkspaceRoots']) {
  test(`dispose stops tooling without waiting for ${stage} to answer`, async () => {
    const { service, dtd, toolingStops } = toolingFixture()
    const registration = gate()
    dtd.delay(stage, registration.promise)
    const failed = assert.rejects(service.ensureTooling(), /cancelled/)
    await tick()
    service.dispose()
    service.dispose()
    await tick()
    assert.deepEqual(toolingStops, [0])
    await failed
    registration.release()
    await tick()
    assert.equal(dtd.closeCount, 1)
    assert.equal(dtd.events.length, 0)
  })
}

test('delayed VM registration drains Stop before registering the next Run', async () => {
  const { service, ports, dtd } = toolingFixture()
  await service.ensureTooling()
  await service.syncTooling()
  const registration = gate()
  dtd.delay('registerVmService', registration.promise)
  ports.debugSessions = () => [createDebugSession()]
  const first = service.syncTooling()
  await tick()
  ports.debugSessions = () => []
  const stop = service.syncTooling()
  ports.debugSessions = () => [createDebugSession({ id: 'next', vmServiceUriSource: 'http://127.0.0.1:2/' })]
  const next = service.syncTooling()
  registration.release()
  await Promise.all([first, stop, next])
  assert.deepEqual(dtd.operations.filter((op) => /^(registerVm:|unregisterVm:|event:debugSession)/.test(op)), [
    'registerVm:http://127.0.0.1:1/', 'event:debugSessionStarted',
    'unregisterVm:http://127.0.0.1:1/', 'event:debugSessionStopped',
    'registerVm:http://127.0.0.1:2/', 'event:debugSessionStarted'
  ])
  service.dispose()
})

test('preview removes an immediately exited pid even when registration is still pending', async () => {
  let value: unknown = []
  const store = createManagedPidStore({
    async get() { return value },
    async set(_key, next) { await new Promise((resolve) => setTimeout(resolve, 1)); value = next }
  })
  const child = fakeChild(321)
  const pending = startPreview('flutter', '/workspace', 'ws://127.0.0.1:1/dtd', 'http://127.0.0.1:2/', {
    spawn: (() => child) as never,
    kill: () => { exit(child, 143) },
    registerPid: (pid) => store.add(pid),
    unregisterPid: (pid) => store.remove(pid)
  })

  await new Promise((resolve) => setImmediate(resolve))
  exit(child)
  await assert.rejects(pending, /exited with code 0/)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(value, [])
})

test('preview kills the process when pid storage rejects during startup', async () => {
  const child = fakeChild(323)
  let killed = 0
  await assert.rejects(startPreview('flutter', '/workspace', 'ws://127.0.0.1:1/dtd', 'http://127.0.0.1:2/', {
    spawn: (() => child) as never,
    kill: () => { killed++ },
    registerPid: async () => { throw new Error('storage unavailable') },
    unregisterPid: async () => {}
  }), /storage unavailable/)
  assert.equal(killed, 1)
})

test('preview keeps pid registered until the process actually exits', async () => {
  let value: unknown = []
  const store = createManagedPidStore({ get: async () => value, set: async (_key, next) => { value = next } })
  const child = fakeChild(322)
  let removals = 0
  const pending = startPreview('flutter', '/workspace', 'ws://127.0.0.1:1/dtd', 'http://127.0.0.1:2/', {
    spawn: (() => child) as never,
    kill: () => { child.killed = true },
    registerPid: (pid) => store.add(pid),
    unregisterPid: (pid) => { removals++; return store.remove(pid) }
  })
  await new Promise((resolve) => setImmediate(resolve))
  child.stdout.write('{"event":"widget_preview.started","params":{"url":"http://127.0.0.1:3/"}}\n')
  await pending
  assert.deepEqual(value, [322])
  assert.deepEqual(value, [322])
  exit(child)
  exit(child)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(removals, 1)
  assert.deepEqual(value, [])
})
