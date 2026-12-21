import assert from 'node:assert/strict'
import test from 'node:test'
import { locationPlan } from './domain/devices/tools.ts'

test('Android adb geo fix takes longitude before latitude; iOS simctl takes latitude first', () => {
  assert.deepEqual(locationPlan({ id: 'emulator-5554', platformType: 'android', isEmulator: true }, 'cupertino'),
    { file: 'adb', args: ['-s', 'emulator-5554', 'emu', 'geo', 'fix', '-122.009', '37.3349'] })
  assert.deepEqual(locationPlan({ id: 'A56B1234-1234-1234-1234-123456789012', platformType: 'ios', isEmulator: true }, 'london'),
    { file: 'xcrun', args: ['simctl', 'location', 'A56B1234-1234-1234-1234-123456789012', 'set', '51.5074,-0.1278'] })
  assert.deepEqual(locationPlan({ id: 'A56B1234-1234-1234-1234-123456789012', platformType: 'ios', isEmulator: true }, 'clear').args,
    ['simctl', 'location', 'A56B1234-1234-1234-1234-123456789012', 'clear'])
})

test('physical devices, forged ids and unapproved locations are refused', () => {
  assert.throws(() => locationPlan({ id: 'emulator-5554', platformType: 'android' }, 'cupertino'), /emulator/)
  assert.throws(() => locationPlan({ id: 'phone', platformType: 'android', isEmulator: true }, 'cupertino'), /emulator/)
  assert.throws(() => locationPlan({ id: 'emulator-5554;evil', platformType: 'android', isEmulator: true }, 'cupertino'), /Invalid/)
  assert.throws(() => locationPlan({ id: 'emulator-5554', platformType: 'android', isEmulator: true }, '0,0'), /known/)
})
