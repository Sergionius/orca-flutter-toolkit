import assert from 'node:assert/strict'
import test from 'node:test'
import { interpretMachineMessage, restartState } from './machine-state.ts'

test('machine events are interpreted independently from process transport', () => {
  assert.deepEqual(interpretMachineMessage({ event: 'app.start', params: { appId: 'app', mode: 'debug', deviceId: 'iphone' } }, null), {
    kind: 'app.start', appId: 'app', mode: 'debug', deviceId: 'iphone', supportsRestart: true
  })
  assert.deepEqual(interpretMachineMessage({ event: 'app.started' }, 'app'), { kind: 'app.started' })
  assert.deepEqual(interpretMachineMessage({ event: 'app.progress', params: { message: 'loading' } }, 'app'), { kind: 'app.progress', progress: 'loading' })
  assert.deepEqual(interpretMachineMessage({ event: 'app.log', params: { message: 'https://secret.test', level: 'error' } }, 'app'), { kind: 'app.log', text: 'https://secret.test', error: true })
  assert.deepEqual(interpretMachineMessage({ event: 'app.started', params: { appId: 'other' } }, 'app'), { kind: 'ignore' })
  assert.equal(restartState(false), 'reloading')
  assert.equal(restartState(true), 'restarting')
})
