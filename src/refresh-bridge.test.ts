import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { watchRefreshRequests } from './adapters/agent/refresh.ts'

function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bridge-')))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return root
}

test('signal bridge matches package, validates input and acknowledges once after Flutter responds', async (t) => {
  const root = project(t)
  const dir = join(root, '.dart_tool/pi_flutter_refresh')
  const replies = join(dir, 'responses')
  const calls = []
  const run = { root, closed: new Promise(() => {}), started: true, mode: 'debug', restart: async (full) => {
    calls.push(full)
    if (full) throw new Error('Rejected by Flutter')
    return 'confirmed'
  } }
  const close = watchRefreshRequests(run, assert.fail)
  t.after(close)
  async function send(fields) {
    const requestId = fields.requestId ?? randomUUID()
    const reply = join(replies, requestId + '.json')
    writeFileSync(join(dir, '.tmp'), JSON.stringify({ protocolVersion: 1, cwd: root, createdAt: Date.now(), mode: 'reload', requestId, ...fields }))
    renameSync(join(dir, '.tmp'), join(dir, 'request.json'))
    for (let i = 0; i < 100 && !existsSync(reply); i++) await sleep(20)
    return JSON.parse(readFileSync(reply, 'utf8'))
  }
  const first = await send({})
  assert.equal(first.status, 'ok')
  assert.equal(first.performedMode, 'reload')
  await send({ requestId: first.requestId })
  assert.equal((await send({ cwd: '/another' })).status, 'workspace_mismatch')
  assert.equal((await send({ mode: 'stop' })).status, 'invalid_request')
  assert.equal((await send({ mode: 'restart' })).status, 'command_failed')
  assert.deepEqual(calls, [false, true])
})

test('a request whose change event never arrives is still answered by the periodic sweep', async (t) => {
  const root = project(t)
  const dir = join(root, '.dart_tool/pi_flutter_refresh')
  const calls = []
  const run = { root, closed: new Promise(() => {}), started: true, mode: 'debug', restart: async () => { calls.push('reload'); return 'confirmed' } }
  const blind = () => ({ on() {}, close() {} })
  const stop = watchRefreshRequests(run, assert.fail, blind)
  t.after(stop)
  const requestId = randomUUID()
  const started = Date.now()
  writeFileSync(join(dir, 'request.json'), JSON.stringify({ protocolVersion: 1, cwd: root, createdAt: Date.now(), mode: 'reload', requestId }))
  const reply = join(dir, 'responses', `${requestId}.json`)
  for (let i = 0; i < 100 && !existsSync(reply); i++) await sleep(20)
  assert.ok(existsSync(reply), 'the sweep answers within the test budget')
  assert.equal(JSON.parse(readFileSync(reply, 'utf8')).status, 'ok')
  assert.ok(Date.now() - started < 1500, `answered after ${Date.now() - started} ms`)
  assert.deepEqual(calls, ['reload'])
})

test('never follow a linked .dart_tool directory', (t) => {
  const root = project(t)
  symlinkSync(tmpdir(), join(root, '.dart_tool'), 'junction')
  assert.throws(() => watchRefreshRequests({ root }, assert.fail), /Unsafe/)
})
