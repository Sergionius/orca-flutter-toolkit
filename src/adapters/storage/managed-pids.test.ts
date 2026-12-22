import assert from 'node:assert/strict'
import test from 'node:test'
import { createManagedPidStore } from './managed-pids.ts'

test('managed pid store merges concurrent additions and removes only requested processes', async () => {
  let value: unknown = [101]
  const store = createManagedPidStore({
    async get() { await new Promise((resolve) => setTimeout(resolve, 1)); return value },
    async set(_key, next) { await new Promise((resolve) => setTimeout(resolve, 1)); value = next }
  })
  await Promise.all([store.add(202), store.addPids([303, 303, undefined, 1]), store.add(202)])
  assert.deepEqual(value, [101, 202, 303])
  await store.remove(202)
  assert.deepEqual(value, [101, 303])
})

test('managed pid store keeps independent tooling, preview and log pids isolated', async () => {
  let value: unknown = []
  const store = createManagedPidStore({ get: async () => value, set: async (_key, next) => { value = next } })
  await Promise.all([store.add(401), store.add(402), store.add(403)])
  await store.remove(402)
  assert.deepEqual(value, [401, 403])
  await store.remove(401)
  assert.deepEqual(value, [403])
})

test('managed pid store retains a process until exit is confirmed', async () => {
  let value: unknown = []
  const store = createManagedPidStore({ get: async () => value, set: async (_key, next) => { value = next } })
  await store.add(909)
  assert.deepEqual(value, [909])
  await store.remove(909)
  assert.deepEqual(value, [])
})

test('managed pid store accepts legacy arrays and clears them for stale recovery', async () => {
  let value: unknown = [11, 'bad', 11, undefined]
  const killed: unknown[] = []
  const store = createManagedPidStore({ get: async () => value, set: async (_key, next) => { value = next } })
  await store.add(22)
  assert.deepEqual(value, [11, 22])
  await store.clearStale((pids) => killed.push(pids))
  assert.deepEqual(killed, [[11, 22]])
  assert.deepEqual(value, [])
})
