import assert from 'node:assert/strict'
import test from 'node:test'
import { createEditorService } from './editor.ts'
import type { EditorPorts } from './ports.ts'
import { registerEditor } from '../../adapters/devtools/editor.ts'

const basePorts = (overrides: Partial<EditorPorts> = {}): EditorPorts => ({
  devices: async () => [], selectedDevice: () => undefined, debugSessions: () => [],
  selectDevice: async () => {}, enablePlatform: async () => {}, hotReload: async () => {}, hotRestart: async () => {},
  navigateToCode: async () => {}, openDevToolsPage: async () => {},
  files: { directories: () => [], hasPubspec: () => true, fromFileUri: () => '/workspace/lib/main.dart' },
  ...overrides
})

test('editor registration preserves devices and coordinates workspace actions', async () => {
  let workspace = 'one'
  const calls: string[] = []
  const ports = basePorts({
    devices: async () => [{ id: 'emulator-5554', name: 'Pixel sdk gphone', platform: 'Android', platformType: 'android' }],
    selectedDevice: () => 'emulator-5554',
    selectDevice: async (id) => { calls.push(`select:${id}`) },
    enablePlatform: async (platform) => { calls.push(`platform:${platform}`) },
    hotReload: async () => { calls.push('reload') }, hotRestart: async () => { calls.push('restart') },
    navigateToCode: async (file) => { calls.push(`file:${file}`) }, openDevToolsPage: async () => { calls.push('devtools') },
    files: { directories: () => ['android'], hasPubspec: () => true, fromFileUri: () => '/workspace/lib/main.dart' }
  })
  const service = createEditorService(ports)
  const registration = service.registration({ id: 'one', path: '/workspace' }, () => workspace === 'one')
  assert.deepEqual(await registration.devices(), {
    devices: [{ id: 'emulator-5554', name: 'Pixel sdk gphone', platform: 'Android', platformType: 'android', category: 'mobile', emulator: true, ephemeral: false, supported: true }],
    selectedDeviceId: 'emulator-5554'
  })
  await registration.selectDevice('emulator-5554'); await registration.enablePlatformType('ios')
  await registration.hotReload(); await registration.hotRestart(); await registration.navigateToCode('file:///workspace/lib/main.dart')
  await registration.openDevToolsPage({ page: 'inspector' })
  assert.deepEqual(calls, ['select:emulator-5554', 'platform:ios', 'reload', 'restart', 'file:/workspace/lib/main.dart', 'devtools'])
  workspace = 'two'
  await assert.rejects(() => registration.hotReload(), /Workspace changed/)
  await assert.rejects(() => registration.selectDevice('emulator-5554'), /Workspace changed/)
  assert.deepEqual(calls, ['select:emulator-5554', 'platform:ios', 'reload', 'restart', 'file:/workspace/lib/main.dart', 'devtools'])
})

test('editor debug sessions expose the public payload without the source URI', () => {
  const service = createEditorService(basePorts({
    debugSessions: () => [{
      id: 'app', name: 'Flutter', vmServiceUri: 'ws://vm', vmServiceUriSource: 'http://vm',
      flutterMode: 'debug', flutterDeviceId: 'device', debuggerType: 'Flutter', projectRootPath: '/workspace'
    }]
  }))
  const registration = service.registration({ id: 'one', path: '/workspace' }, () => true)
  assert.deepEqual(registration.debugSessions(), {
    debugSessions: [{
      id: 'app', name: 'Flutter', vmServiceUri: 'ws://vm', flutterMode: 'debug', flutterDeviceId: 'device',
      debuggerType: 'Flutter', projectRootPath: '/workspace'
    }]
  })
})

test('editor transport reports registration failures', async () => {
  const roots: string[][] = []
  const client = { registerService: async (_service: string, method: string) => { if (method === 'hotRestart') throw new Error('registration failed') }, setWorkspaceRoots: async (value: string[]) => { roots.push(value) } }
  await assert.rejects(() => registerEditor({ client } as never, {
    workspaceId: 'one', root: '/workspace', packageRoot: '/workspace', isCurrent: () => true, toolingIdentity: {},
    devices: async () => ({ devices: [] }), debugSessions: () => ({ debugSessions: [] }), activeLocation: () => ({ selections: [] }),
    selectDevice: async () => ({ type: 'Success' }), enablePlatformType: async () => ({ type: 'Success' }), hotReload: async () => ({ type: 'Success' }),
    hotRestart: async () => ({ type: 'Success' }), navigateToCode: async () => ({ type: 'Success' }), openDevToolsPage: async () => ({ type: 'Success' })
  }), /registration failed/)
  assert.deepEqual(roots, [])
})

test('editor registration rejects callbacks after switching packages in one workspace', async () => {
  let packageRoot = '/workspace/packages/one'; const calls: string[] = []
  const service = createEditorService(basePorts({ selectDevice: async () => { calls.push('select') } }))
  const registration = service.registration({ id: 'one', path: packageRoot }, () => packageRoot === '/workspace/packages/one')
  packageRoot = '/workspace/packages/two'
  await assert.rejects(() => registration.selectDevice('device'), /Workspace changed/)
  assert.deepEqual(calls, [])
})

test('editor registration rejects callbacks from an old workspace visit after returning to it', async () => {
  let visit = 'A:first'; const calls: string[] = []
  const service = createEditorService(basePorts({ selectDevice: async () => { calls.push('select') } }))
  const registration = service.registration({ id: 'A', path: '/a' }, () => visit === 'A:first')
  visit = 'B'; visit = 'A:second'
  await assert.rejects(() => registration.selectDevice('device'), /Workspace changed/)
  assert.deepEqual(calls, [])
})

test('editor registration rejects callbacks after tooling replacement in the same package', async () => {
  let active = true; const calls: string[] = []
  const service = createEditorService(basePorts({ selectDevice: async () => { calls.push('select') } }))
  const registration = service.registration({ id: 'one', path: '/workspace' }, () => active)
  active = false
  await assert.rejects(() => registration.selectDevice('device'), /Workspace changed/)
  assert.deepEqual(calls, [])
})

test('invalidated registrations reject synchronous callbacks without touching external ports', async () => {
  let active = true
  let externalCalls = 0
  const service = createEditorService(basePorts({
    devices: async () => { externalCalls++; return [] },
    debugSessions: () => { externalCalls++; return [] },
    files: { directories: () => { externalCalls++; return [] }, hasPubspec: () => { externalCalls++; return true }, fromFileUri: () => '/workspace/main.dart' },
    navigateToCode: async () => { externalCalls++ }, openDevToolsPage: async () => { externalCalls++ }
  }))
  const registration = service.registration({ id: 'one', path: '/workspace' }, () => active)
  active = false
  await assert.rejects(() => registration.devices(), /Workspace changed/)
  assert.throws(() => registration.debugSessions(), /Workspace changed/)
  assert.throws(() => registration.activeLocation(), /Workspace changed/)
  await assert.rejects(() => registration.navigateToCode('file:///workspace/main.dart'), /Workspace changed/)
  await assert.rejects(() => registration.openDevToolsPage({ page: 'inspector' }), /Workspace changed/)
  assert.equal(externalCalls, 0)
})

test('editor registration rejects unsupported and external file URIs', async () => {
  const service = createEditorService(basePorts({ files: { directories: () => [], hasPubspec: () => true, fromFileUri: () => '/outside/file.dart' } }))
  const registration = service.registration({ id: 'one', path: '/workspace' }, () => true)
  await assert.rejects(() => registration.navigateToCode('https://example.com/file.dart'), /Unsupported URI scheme/)
  await assert.rejects(() => registration.navigateToCode('file:///outside/file.dart'), /not in the focused workspace/)
})
