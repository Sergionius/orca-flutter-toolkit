import assert from 'node:assert/strict'
import test from 'node:test'
import { projectSessionSnapshot } from './snapshot.ts'

test('projects active and completed run state without exposing internals', () => {
  const snapshot = projectSessionSnapshot({
    workspaceId: 'A', projects: ['.'], projectNames: { '.': 'app' }, packageName: '.',
    device: null, configuration: null, build: null, tests: null, logStream: null, canRerun: true,
    run: {
      state: 'running', progress: '75%', error: '', title: 'Flutter: Run', device: 'iPhone', mode: 'debug',
      supportsRestart: true, done: false, logs: Array.from({ length: 205 }, (_, i) => `line ${i}`), logHistory: null
    }
  })
  assert.equal(snapshot.state, 'running')
  assert.equal(snapshot.progress, '75%')
  assert.equal(snapshot.canRerun, true)
  assert.equal(snapshot.logs.length, 200)
  assert.equal(snapshot.logs.at(-1), 'line 204')
  assert.equal(snapshot.logs[0], 'line 5')
  assert.deepEqual(snapshot.session, { title: 'Flutter: Run', device: 'iPhone', mode: 'debug', canReload: true })

  const completed = projectSessionSnapshot({
    workspaceId: 'A', projects: [], projectNames: {}, packageName: null, device: null, configuration: null,
    build: null, tests: null, logStream: null, canRerun: true,
    run: { state: 'idle', progress: '', error: 'failed', title: 'Flutter: Run', device: null, mode: 'debug', supportsRestart: true, done: true, logs: ['kept'], logHistory: null }
  })
  assert.equal(completed.state, 'idle')
  assert.equal(completed.error, 'failed')
  assert.equal(completed.session, null)
  assert.deepEqual(completed.logs, ['kept'])
})
