import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { startPreview } from './preview.ts'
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
