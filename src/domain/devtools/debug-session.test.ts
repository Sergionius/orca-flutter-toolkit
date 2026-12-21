import assert from 'node:assert/strict'
import test from 'node:test'
import { debugSessionTransition } from './debug-session.ts'

const session = { id: 'app', name: 'Flutter', flutterMode: 'debug', flutterDeviceId: 'phone', debuggerType: 'Flutter' as const, projectRootPath: '/project' }

test('debug session transitions preserve DTD lifecycle semantics', () => {
  assert.deepEqual(debugSessionTransition(undefined, session), { kind: 'debugSessionStarted', debugSession: session })
  assert.deepEqual(debugSessionTransition(session, { ...session, name: 'Flutter (rerun)' }), { kind: 'debugSessionChanged', debugSession: { ...session, name: 'Flutter (rerun)' } })
  assert.deepEqual(debugSessionTransition(session, undefined), { kind: 'debugSessionStopped', debugSessionId: 'app' })
  assert.equal(debugSessionTransition(undefined, undefined), null)
})
