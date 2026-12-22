import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyRunLog, createRunLogHistory, filterRunLogs, MAX_RUN_LOG_BYTES, MAX_RUN_LOG_MESSAGE_BYTES } from './logs.ts'

 test('run log history assigns monotonic ids and keeps duplicate messages', () => {
  const history = createRunLogHistory('history-a')
  const first = history.add('same', 'info', 100)
  const second = history.add('same', 'warning', 101)
  assert.deepEqual([first?.id, second?.id], [1, 2])
  assert.deepEqual(history.logs, ['same', 'same'])
  assert.equal(history.bounds().lastId, 2)
})

test('run log history truncates Unicode by UTF-8 bytes and bounds total memory', () => {
  const history = createRunLogHistory('history-b')
  const long = '🙂'.repeat(MAX_RUN_LOG_MESSAGE_BYTES)
  const record = history.add(long)
  assert.ok(record)
  assert.ok(new TextEncoder().encode(record.message).byteLength <= MAX_RUN_LOG_MESSAGE_BYTES)
  assert.match(record.message, /truncated/)
  for (let i = 0; i < 2_100; i++) history.add('x'.repeat(2_000))
  assert.ok(history.records.length <= 2_000)
  assert.ok(history.records.reduce((size, item) => size + new TextEncoder().encode(item.message).byteLength, 0) <= MAX_RUN_LOG_BYTES)
  assert.ok(history.evicted > 0)
})

test('clear retains ids and page operations use ids rather than text', () => {
  const history = createRunLogHistory('history-c')
  history.add('duplicate')
  history.add('duplicate')
  assert.deepEqual(history.after(1).map((item) => item.id), [2])
  history.clear()
  assert.equal(history.bounds().count, 0)
  assert.equal(history.add('new')?.id, 3)
})

test('classification prioritizes explicit errors and leaves unknown output informational', () => {
  assert.equal(classifyRunLog('anything', true), 'error')
  assert.equal(classifyRunLog('Warning: slow frame'), 'warning')
  assert.equal(classifyRunLog('Error: failed request'), 'error')
  assert.equal(classifyRunLog('stderr text'), 'info')
})

test('run log filters are pure and combine time, level and substring', () => {
  const history = createRunLogHistory('history-d')
  history.add('Ready', 'info', 10)
  history.add('Warning: slow', 'warning', 20)
  history.add('Warning: failed', 'error', 30)
  const result = filterRunLogs(history.records, { text: 'WARN', since: 15, until: 25 })
  assert.deepEqual(result.map((item) => item.id), [2])
})
