import assert from 'node:assert/strict'
import test from 'node:test'
import { createDebugSessions } from './debug-sessions.ts'

const run = {
  root: '/workspace/app',
  mode: 'debug',
  deviceId: 'pixel',
  title: 'Flutter: Run',
  appId: 'app-1',
  done: false,
  vmServiceUri: 'http://127.0.0.1:1234/token/'
}

test('debug sessions project the minimal active run and preserve both VM URI forms', () => {
  const sessions = createDebugSessions({
    currentRun: () => run,
    vmServiceUri: (uri) => uri.replace('http://', 'ws://') + 'ws'
  })('workspace')

  assert.deepEqual(sessions, [{
    id: 'app-1',
    name: 'Flutter: Run',
    vmServiceUri: 'ws://127.0.0.1:1234/token/ws',
    vmServiceUriSource: 'http://127.0.0.1:1234/token/',
    flutterMode: 'debug',
    flutterDeviceId: 'pixel',
    debuggerType: 'Flutter',
    projectRootPath: '/workspace/app'
  }])
})

test('debug sessions omit missing app ids and completed runs', () => {
  let current = { ...run, appId: null }
  const sessions = createDebugSessions({ currentRun: () => current, vmServiceUri: () => 'ws://unused' })
  assert.deepEqual(sessions('workspace'), [])
  current = { ...run, done: true }
  assert.deepEqual(sessions('workspace'), [])
  assert.deepEqual(sessions(null), [])
})

test('public debug session payload excludes the source VM URI', async () => {
  const { debugSessionPayload } = await import('../../domain/devtools/debug-session.ts')
  const [session] = createDebugSessions({ currentRun: () => run, vmServiceUri: () => 'ws://vm' })('workspace')
  assert.deepEqual(debugSessionPayload(session), {
    id: 'app-1',
    name: 'Flutter: Run',
    vmServiceUri: 'ws://vm',
    flutterMode: 'debug',
    flutterDeviceId: 'pixel',
    debuggerType: 'Flutter',
    projectRootPath: '/workspace/app'
  })
})
