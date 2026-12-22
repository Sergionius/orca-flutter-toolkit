import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { MAX_STREAM_LINES, NativeLogStream, logStreamPlan } from './adapters/flutter/log-stream.ts'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('log streams are finite plans for a validated live emulator only', () => {
  assert.deepEqual(logStreamPlan({ id: 'emulator-5554', platformType: 'android', isEmulator: true }).args,
    ['-s', 'emulator-5554', 'logcat', '-T', '1', '-v', 'brief', '*:E'])
  assert.match(logStreamPlan({ id: 'A56B1234-1234-1234-1234-123456789012', platformType: 'ios', isEmulator: true }).args.at(-1), /messageType == error/)
  assert.throws(() => logStreamPlan({ id: 'serial-01', platformType: 'android', isEmulator: true }), /require/)
  assert.throws(() => logStreamPlan({ id: 'emulator-5554', platformType: 'android' }), /emulator/)
  assert.throws(() => logStreamPlan({ id: 'emulator-5554;evil', platformType: 'android', isEmulator: true }), /emulator/)
})

function fakeChild() {
  return Object.assign(new EventEmitter(), { pid: 4200, stdout: new PassThrough(), stderr: new PassThrough() })
}

// All tests inject a no-op kill: nothing here may signal a real process group.
const kills = []
const noKill = (pid) => kills.push(pid)

test('a stream redacts lines, bounds the buffer and counts what it drops', async () => {
  let notifies = 0
  const stream = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test errors' }, { spawn: () => fakeChild(), kill: noKill, maxLines: 3, notify: () => { notifies++ } })
  stream.start()
  assert.equal(stream.state, 'running')
  const child = stream.child
  for (const line of ['Bearer secret123', 'one', 'two', 'three', 'four']) child.stdout.write(`${line}\n`)
  await sleep(400) // the notify debounce keeps the panel calm under bursts
  const snap = stream.snapshot()
  assert.equal(notifies, 1)
  // The buffer keeps the newest lines; the oldest are dropped and counted.
  assert.deepEqual(snap.lines, ['two', 'three', 'four'])
  assert.equal(snap.dropped, 2)
  assert.equal(snap.state, 'running')
  child.stdout.write('Bearer late456\n')
  await sleep(400)
  assert.deepEqual(stream.snapshot().lines, ['three', 'four', 'Bearer [redacted]'])
  assert.doesNotMatch(stream.snapshot().lines.join(' '), /secret123|late456/)
})

test('a stopped stream keeps its lines and frees the subprocess', async () => {
  const stream = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test' }, { spawn: () => fakeChild(), kill: noKill, maxLines: MAX_STREAM_LINES })
  stream.start()
  const child = stream.child
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.stdout.write('crash line\n')
  stream.stop()
  assert.equal(stream.state, 'stopping')
  assert.deepEqual(kills, [4200], 'stop signals the child through the injected kill')
  child.emit('exit')
  await exited
  assert.equal(stream.state, 'stopped')
  assert.deepEqual(stream.snapshot().lines, ['crash line'])
  assert.equal(stream.child, null)
  // stopping again is harmless
  stream.stop()
  assert.equal(stream.state, 'stopped')
})

test('a stream that exits on its own reports stopped, and a broken spawn never starts', async () => {
  const child = fakeChild()
  const stream = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test' }, { spawn: () => child, kill: noKill })
  stream.start()
  child.stdout.write('gone\n')
  child.emit('exit')
  assert.equal(stream.state, 'stopped')
  assert.equal(stream.snapshot().lines.length, 1)
  assert.equal(stream.snapshot().error, '', 'a stream with lines just ended')

  // A stream that dies without a single line is a disconnected device, and says so.
  const silent = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test' }, { spawn: () => fakeChild(), kill: noKill })
  silent.start()
  silent.child.emit('exit')
  assert.equal(silent.state, 'stopped')
  assert.match(silent.snapshot().error, /ended immediately/)

  const failing = new NativeLogStream({ file: 'missing-tool', args: [], source: 'Test' }, { spawn: () => { throw new Error('spawn failed') }, kill: noKill })
  failing.start()
  assert.equal(failing.state, 'stopped')
  assert.match(failing.snapshot().error, /spawn failed/)
})

test('stderr feeds the same bounded buffer', async () => {
  const stream = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test' }, { spawn: () => fakeChild(), kill: noKill })
  stream.start()
  stream.child.stderr.write('from stderr\n')
  await sleep(400)
  assert.deepEqual(stream.snapshot().lines, ['from stderr'])
})

test('a vm service uri leaking into device logs is redacted in both schemes', () => {
  // Regression from the 1.3 review: logcat can carry the app's ws:// uri with its token.
  const stream = new NativeLogStream({ file: 'sh', args: ['-c', 'true'], source: 'Test' }, { spawn: () => fakeChild(), kill: noKill })
  stream.start()
  stream.child.stdout.write('Flutter VM Service listening on ws://127.0.0.1:52436/4XyH1S2XlSg=/ws\n')
  return sleep(400).then(() => {
    const line = stream.snapshot().lines.join(' ')
    assert.match(line, /\[link\]/)
    assert.doesNotMatch(line, /4XyH1S2XlSg|52436/)
  })
})
