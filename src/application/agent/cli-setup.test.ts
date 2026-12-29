import assert from 'node:assert/strict'
import test from 'node:test'
import { createCliSetup } from './cli-setup.ts'
import type { CliInstallationPort } from './ports.ts'

test('cli setup delegates status, install and remove to the installation port', async () => {
  const calls: string[] = []
  const port: CliInstallationPort = {
    version: '1.10.0',
    runtimeFiles: [],
    inspect: async () => { calls.push('status'); return { state: 'absent', version: null, expectedVersion: '1.10.0', commandPath: '/tmp/flutter-toolkit', pathCommand: null, pathReady: false, node: { available: true, version: 'v22.6.0' }, sourceRoot: '/plugin' } },
    install: async () => { calls.push('install'); return { status: await port.inspect(), installed: true, message: 'installed' } },
    remove: async () => { calls.push('remove'); return { status: await port.inspect(), installed: false, message: 'removed' } }
  }
  const setup = createCliSetup(port)
  assert.equal((await setup.status()).state, 'absent')
  assert.equal((await setup.install()).installed, true)
  assert.equal((await setup.remove()).installed, false)
  assert.deepEqual(calls, ['status', 'install', 'status', 'remove', 'status'])
})
