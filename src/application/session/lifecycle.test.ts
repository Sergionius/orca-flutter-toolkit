import assert from 'node:assert/strict'
import test from 'node:test'
import { createApplicationLifecycle } from './lifecycle.ts'

test('lifecycle recovers before initialization and initializes once', async () => {
  const events: string[] = []
  const lifecycle = createApplicationLifecycle({
    recover: async () => { events.push('recover') },
    initialize: async () => { events.push('initialize') },
    dispose: [() => { events.push('dispose') }]
  })

  await Promise.all([lifecycle.init(), lifecycle.init()])
  lifecycle.dispose()
  lifecycle.dispose()
  assert.deepEqual(events, ['recover', 'initialize', 'dispose'])
})

test('lifecycle releases every owner after initialization failure and repeated dispose', async () => {
  let releases = 0
  const lifecycle = createApplicationLifecycle({
    recover: async () => {},
    initialize: async () => { throw new Error('startup failed') },
    dispose: [() => { releases++ }, () => { releases++ }]
  })

  await assert.rejects(lifecycle.init(), /startup failed/)
  lifecycle.dispose()
  lifecycle.dispose()
  assert.equal(releases, 2)
})

test('synchronous dispose ignores an owner failure and remains idempotent', () => {
  let releases = 0
  const lifecycle = createApplicationLifecycle({
    recover: async () => {},
    initialize: async () => {},
    dispose: [() => { releases++; throw new Error('cleanup failed') }, () => { releases++ }]
  })

  lifecycle.dispose()
  lifecycle.dispose()
  assert.equal(releases, 2)
})

test('dispose during async initialization prevents completion and is idempotent', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const events: string[] = []
  const lifecycle = createApplicationLifecycle({
    recover: async () => { events.push('recover') },
    initialize: async () => { events.push('initialize'); await gate; events.push('initialized') },
    dispose: [() => { events.push('dispose') }]
  })

  const pending = lifecycle.init()
  await new Promise<void>((resolve) => setImmediate(resolve))
  lifecycle.dispose()
  lifecycle.dispose()
  release()
  await pending
  assert.deepEqual(events, ['recover', 'initialize', 'dispose', 'initialized'])
})
