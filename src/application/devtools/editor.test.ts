import assert from 'node:assert/strict'
import test from 'node:test'
import { createEditorService } from './editor.ts'
import type { EditorPorts } from './ports.ts'
import { registerEditor } from '../../adapters/devtools/editor.ts'

test('editor registration preserves devices and coordinates workspace actions', async () => {
  let workspace = 'one'
  const calls: string[] = []
  const ports: EditorPorts = {
    currentWorkspaceId: () => workspace,
    devices: async () => [{ id: 'emulator-5554', name: 'Pixel sdk gphone', platform: 'Android', platformType: 'android' }],
    selectedDevice: () => 'emulator-5554',
    debugSessions: () => [],
    selectDevice: async (id) => { calls.push(`select:${id}`) },
    enablePlatform: async (platform) => { calls.push(`platform:${platform}`) },
    hotReload: async () => { calls.push('reload') },
    hotRestart: async () => { calls.push('restart') },
    navigateToCode: async (file) => { calls.push(`file:${file}`) },
    openDevToolsPage: async () => { calls.push('devtools') },
    files: { directories: () => ['android'], hasPubspec: () => true, fromFileUri: () => '/workspace/lib/main.dart' }
  }
  const service = createEditorService(ports)
  const registration = service.registration({ id: 'one', path: '/workspace' })
  assert.deepEqual(await registration.devices(), {
    devices: [{ id: 'emulator-5554', name: 'Pixel sdk gphone', platform: 'Android', platformType: 'android', category: 'mobile', emulator: true, ephemeral: false, supported: true }],
    selectedDeviceId: 'emulator-5554'
  })
  await registration.selectDevice('emulator-5554')
  await registration.enablePlatformType('ios')
  await registration.hotReload()
  await registration.hotRestart()
  await registration.navigateToCode('file:///workspace/lib/main.dart')
  await registration.openDevToolsPage({ page: 'inspector' })
  assert.deepEqual(calls, ['select:emulator-5554', 'platform:ios', 'reload', 'restart', 'file:/workspace/lib/main.dart', 'devtools'])

  workspace = 'two'
  await assert.rejects(() => registration.hotReload(), /Workspace changed/)
  await assert.rejects(() => registration.selectDevice('emulator-5554'), /Workspace changed/)
  assert.deepEqual(calls, ['select:emulator-5554', 'platform:ios', 'reload', 'restart', 'file:/workspace/lib/main.dart', 'devtools'])
})

test('editor transport reports registration failures', async () => {
  const client = {
    registerService: async (_service: string, method: string) => { if (method === 'hotRestart') throw new Error('registration failed') },
    setWorkspaceRoots: async () => {}
  }
  await assert.rejects(() => registerEditor({ client } as never, {
    workspaceId: 'one', root: '/workspace', devices: async () => ({ devices: [] }), debugSessions: () => ({ debugSessions: [] }),
    activeLocation: () => ({ selections: [] }), selectDevice: async () => ({ type: 'Success' }),
    enablePlatformType: async () => ({ type: 'Success' }), hotReload: async () => ({ type: 'Success' }),
    hotRestart: async () => ({ type: 'Success' }), navigateToCode: async () => ({ type: 'Success' }),
    openDevToolsPage: async () => ({ type: 'Success' })
  }), /registration failed/)
})

test('editor registration rejects unsupported and external file URIs', async () => {
  const ports: EditorPorts = {
    currentWorkspaceId: () => 'one', devices: async () => [], selectedDevice: () => undefined, debugSessions: () => [],
    selectDevice: async () => {}, enablePlatform: async () => {}, hotReload: async () => {}, hotRestart: async () => {},
    navigateToCode: async () => {}, openDevToolsPage: async () => {},
    files: { directories: () => [], hasPubspec: () => true, fromFileUri: () => '/outside/file.dart' }
  }
  const service = createEditorService(ports)
  const registration = service.registration({ id: 'one', path: '/workspace' })
  await assert.rejects(() => registration.navigateToCode('https://example.com/file.dart'), /Unsupported URI scheme/)
  await assert.rejects(() => registration.navigateToCode('file:///outside/file.dart'), /not in the focused workspace/)
})
