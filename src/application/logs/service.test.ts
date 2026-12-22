import assert from 'node:assert/strict'
import test from 'node:test'
import { createLogsService } from './service.ts'

function fakeHandle() {
  return {
    state: 'starting',
    child: { pid: 1234 },
    start() { this.state = 'running' },
    stop() { this.state = 'stopping' },
    snapshot() { return { state: this.state, source: 'Test errors', lines: [], dropped: 0, error: '' } }
  }
}

test('logs service reserves a workspace before awaiting device verification', async () => {
  let release: (() => void) | undefined
  const verified = new Promise((resolve) => { release = () => resolve({ id: 'emulator-5554', isEmulator: true, platformType: 'android' }) })
  const service = createLogsService({
    currentWorkspace: async () => ({ id: 'A' }),
    verifyDevice: async () => await verified,
    execute: async () => ({ stdout: '' }),
    createStream: () => fakeHandle(),
    addPid: async () => {},
    onChange: () => {}
  })
  const first = service.start({ workspaceId: 'A', id: 'emulator-5554' })
  await assert.rejects(service.start({ workspaceId: 'A', id: 'emulator-5554' }), /already running/)
  release?.()
  await first
  assert.equal(service.snapshot('A')?.state, 'running')
  assert.deepEqual(service.snapshot('B'), null)
  service.dispose()
})
