import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceLogPlan, nativeLogLines } from './domain/devices/logs.ts'

test('native error snapshots are finite and tied to a validated emulator id', () => {
  assert.deepEqual(deviceLogPlan({ id: 'emulator-5554', platformType: 'android', isEmulator: true }).args,
    ['-s', 'emulator-5554', 'logcat', '-d', '-t', '120', '-v', 'brief', '*:E'])
  assert.match(deviceLogPlan({ id: 'A56B1234-1234-1234-1234-123456789012', platformType: 'ios', isEmulator: true }).source, /iOS Simulator/)
  assert.throws(() => deviceLogPlan({ id: 'serial-01', platformType: 'android', isEmulator: true }), /require/)
  assert.throws(() => deviceLogPlan({ id: 'emulator-5554', platformType: 'android' }), /emulator/)
  assert.throws(() => deviceLogPlan({ id: 'emulator-5554;evil', platformType: 'android', isEmulator: true }), /emulator/)
})

test('device logs are bounded and common secrets and links are redacted', () => {
  const lines = nativeLogLines('Bearer abc123\npassword=mysecret\nhttps://host/path?token=abc\n' + 'x\n'.repeat(150))
  assert.equal(lines.length, 120)
  assert.doesNotMatch(nativeLogLines('Bearer abc123\npassword=mysecret\nhttps://host/path?token=abc\n{"token":"json-token","apiKey":"private-api","access_token":"access-123"}\nAuthorization: Bearer auth-987\nx-api-key: header-key').join(' '),
    /abc123|mysecret|host\/path|json-token|private-api|access-123|auth-987|header-key/)
  // Regression from the 1.3 review: device logs can carry the app's vm service uri with its token.
  assert.doesNotMatch(nativeLogLines('ws://127.0.0.1:52436/4XyH1S2XlSg=/ws\nwss://127.0.0.1:9101/Tok3n=/ws\nhttp://127.0.0.1:8080/AbCd=/').join(' '),
    /4XyH1S2XlSg|Tok3n|AbCd=/)
  assert.ok(nativeLogLines('ws://127.0.0.1:52436/4XyH1S2XlSg=/ws')[0].includes('[link]'))
})
