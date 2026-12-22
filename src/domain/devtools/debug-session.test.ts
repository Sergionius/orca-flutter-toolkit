import assert from 'node:assert/strict'
import test from 'node:test'
import { debugSessionPayload, debugSessionTransition } from './debug-session.ts'

const session = { id: 'app', name: 'Flutter', flutterMode: 'debug', flutterDeviceId: 'phone', debuggerType: 'Flutter' as const, projectRootPath: '/project' }

test('debug session transitions preserve DTD lifecycle semantics', () => {
  assert.deepEqual(debugSessionTransition(undefined, session), { kind: 'debugSessionStarted', debugSession: session })
  assert.deepEqual(debugSessionTransition(session, { ...session, name: 'Flutter (rerun)' }), { kind: 'debugSessionChanged', debugSession: { ...session, name: 'Flutter (rerun)' } })
  assert.deepEqual(debugSessionTransition(session, undefined), { kind: 'debugSessionStopped', debugSessionId: 'app' })
  assert.equal(debugSessionTransition(undefined, undefined), null)
})

test('debug session keeps source and WebSocket VM URIs distinct', () => {
  const value = {
    ...session,
    vmServiceUri: 'ws://127.0.0.1:50374/token=/ws',
    vmServiceUriSource: 'http://127.0.0.1:50374/token=/'
  }
  assert.equal(value.vmServiceUriSource, 'http://127.0.0.1:50374/token=/')
  assert.equal(value.vmServiceUri, 'ws://127.0.0.1:50374/token=/ws')
  assert.deepEqual(debugSessionPayload(value), {
    ...session,
    vmServiceUri: 'ws://127.0.0.1:50374/token=/ws'
  })
})
