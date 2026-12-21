import assert from 'node:assert/strict'
import test from 'node:test'
import { createDevicesService } from './service.ts'
import { createDeviceVerification } from './verification.ts'

test('devices service revalidates selection and keeps workspace preferences', async () => {
  const calls: string[] = []
  const service = createDevicesService({
    workspace: async () => ({ id: 'one', path: '/one', flutter: 'flutter', dart: 'dart' }),
    list: async () => [{ id: 'phone', name: 'Phone', platform: 'ios', platformType: 'ios', emulatorId: null }],
    emulators: async () => [],
    selected: () => null,
    remember: async (id, value) => calls.push(`${id}:${value.id}`),
    launch: async () => 'typed'
  })
  assert.equal(await service.selectDevice('phone', 'one'), 'Device: Phone')
  assert.deepEqual(calls, ['one:phone'])
  await assert.rejects(() => service.selectDevice('missing', 'one'), /Device not found/)
  await assert.rejects(() => service.selectDevice('phone', 'other'), /Workspace changed/)
})

test('device selection does not remember after context changes while devices load', async () => {
  let current = true
  let release!: () => void
  const listed = new Promise<void>((resolve) => { release = resolve })
  let remembered = 0
  const service = createDevicesService({
    workspace: async () => ({ id: 'one', path: '/one', flutter: 'flutter', dart: 'dart' }),
    list: async () => { await listed; return [{ id: 'phone', name: 'Phone', platform: 'ios', platformType: 'ios', emulatorId: null }] },
    emulators: async () => [], selected: () => null,
    remember: async () => { remembered++ }, launch: async () => 'typed'
  })
  const request = service.selectDevice('phone', 'one', () => current)
  current = false
  release()
  await assert.rejects(request, /Workspace changed/)
  assert.equal(remembered, 0)
})

test('device verification uses the requested workspace and rejects stale selection', async () => {
  let workspaceId = 'one'
  let selected = 'phone'
  const service = createDeviceVerification({
    currentWorkspace: async () => ({ id: workspaceId, path: '/one', flutter: 'flutter', dart: 'dart' }),
    selected: () => ({ id: selected, name: 'Phone' }),
    list: async () => [{ id: 'phone', name: 'Phone', platform: 'android', platformType: 'android', emulatorId: null }],
    isEmulator: async () => { selected = 'other'; return true }
  })
  await assert.rejects(() => service.verify('one', 'phone'), /changed/)
  workspaceId = 'two'
  await assert.rejects(() => service.verify('one', 'phone'), /first/)
})

test('next device cycles through the live list and emulator launch validates ids', async () => {
  let selected = 'one'
  const service = createDevicesService({
    workspace: async () => ({ id: selected, path: '/one', flutter: 'flutter', dart: 'dart' }),
    list: async () => [{ id: 'a', name: 'A', platform: 'android', platformType: 'android', emulatorId: null }, { id: 'b', name: 'B', platform: 'android', platformType: 'android', emulatorId: null }],
    emulators: async () => [],
    selected: () => ({ id: 'a', name: 'A' }),
    remember: async () => {},
    launch: async (_workspace, id) => `launch:${id}`
  })
  assert.equal(await service.nextDevice(), 'Device: B')
  assert.equal(await service.launchEmulator('Pixel_1'), 'launch:Pixel_1')
  await assert.rejects(() => service.launchEmulator('bad;command'), /Invalid emulator id/)
})
