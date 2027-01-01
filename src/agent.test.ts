import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { promisify } from 'node:util'
import { refreshMode } from './adapters/agent/refresh.ts'
import { classifyRefreshPath, classifyRefreshPaths } from './domain/run/refresh-policy.ts'
import { createRunLogHistory } from './domain/run/logs.ts'
import { requestAgent } from './adapters/agent/client.ts'
import { followLogs, parseLogsArguments } from './adapters/agent/logs.ts'
import { serveAgent } from './adapters/agent/server.ts'

const exec = promisify(execFile)

test('agent refresh classifies UI, model, DI, localization and irrelevant changes', () => {
  assert.equal(classifyRefreshPath('android/app/src/main/kotlin/Main.kt'), 'rebuild')
  assert.equal(classifyRefreshPaths(['lib/ui.dart', 'README.md']), 'reload')
  const mode = (...files) => refreshMode('/project', files)
  assert.equal(mode('lib/widgets/header.dart'), 'reload')
  for (const changed of ['lib/models/user.dart', 'lib/config/di.dart', 'lib/main_dev.dart', 'lib/a.g.dart', 'lib/l10n/app.arb', 'assets/logo.svg', 'pubspec.yaml']) {
    assert.equal(mode(changed, 'lib/ui/main_page2.dart'), 'restart')
  }
  assert.equal(mode('docs/changelog.md', 'test/a.dart'), null)
  assert.throws(() => mode('../other/lib/main.dart'), /outside/)
})

test('real Unix socket and CLI isolate packages, return confirmations, reject unknown methods and clean up', { skip: process.platform === 'win32' }, async (t) => {
  const home = mkdtempSync('/tmp/orca-cli-')
  const calls = []
  let finish
  const closed = new Promise((resolve) => { finish = resolve })
  t.after(() => { finish(); rmSync(home, { recursive: true, force: true }) })
  const cli = async (cwd, ...args) => JSON.parse((await exec(process.execPath, ['--experimental-strip-types', new URL('../bin/flutter-toolkit.ts', import.meta.url).pathname, ...args, '--json'], { cwd, env: { ...process.env, HOME: home } })).stdout)
  const version = await exec(process.execPath, ['--experimental-strip-types', new URL('../bin/flutter-toolkit.ts', import.meta.url).pathname, '--version'], { cwd: home, env: { ...process.env, HOME: home } })
  const expected = createRequire(import.meta.url)('../package.json').version
  assert.equal(version.stdout.trim(), `flutter-toolkit ${expected}`)
  const help = await exec(process.execPath, ['--experimental-strip-types', new URL('../bin/flutter-toolkit.ts', import.meta.url).pathname, '--help'], { cwd: home, env: { ...process.env, HOME: home } })
  assert.match(help.stdout, /Usage: flutter-toolkit/)
  for (const name of ['a', 'b']) {
    const root = join(home, name)
    mkdirSync(join(root, 'lib'), { recursive: true })
    writeFileSync(join(root, 'pubspec.yaml'), 'name: test')
    const history = createRunLogHistory(`test-${name}`)
    history.add('line https://example.test/hidden')
    const run = { root, state: 'running', mode: 'debug', progress: '', error: '', title: 'Run', deviceId: name, device: name, appId: null, started: true, supportsRestart: true, done: false, links: {}, history, get logs() { return history.logs }, closed, agentIntegration: async () => ({ workspaceId: name, packageName: 'test', mode: 'smart', status: 'tracking', reason: null, reasonCode: null, refreshAvailable: true, refreshExpected: true, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: 'available', agentBridge: 'enabled' }), refresh: async ({ mode }) => { calls.push([name, mode === 'restart']); return { message: 'confirmed', mode } }, restart: async (full) => { calls.push([name, full]); return 'confirmed' }, stop: async () => {}, signal: () => {} }
    await serveAgent(run, home)
    await assert.rejects(serveAgent(run, home), /Another worker/)
    assert.equal((await cli(join(root, 'lib'), 'status')).device, name)
    const status = await cli(root, 'status')
    assert.equal(status.automation.refreshAvailable, true)
    assert.equal(status.automation.refreshExpected, true)
    assert.deepEqual((await cli(root, 'logs')).logs, ['line [link]'])
    assert.equal((await cli(root, 'logs', '--tail', '1')).records[0].message, 'line [link]')
    assert.equal(history.records[0].message, 'line https://example.test/hidden')
    history.add('Warning: slow', 'warning', 100)
    history.add('Error: failed', 'error', 200)
    const structured = await requestAgent(root, { version: 1, operation: 'read_logs', limit: 2 }, home) as { ok: boolean; records: { message: string }[]; cursor: number; historyId: string }
    assert.equal(structured.ok, true)
    assert.deepEqual(structured.records.map((record) => record.message), ['Warning: slow', 'Error: failed'])
    assert.equal(structured.cursor, 3)
    assert.equal(structured.historyId, 'test-' + name)
    const filtered = await requestAgent(root, { version: 1, operation: 'read_logs', cursor: 0, level: 'error', untilId: structured.cursor }, home) as { records: { message: string }[]; cursor: number }
    assert.deepEqual(filtered.records.map((record) => record.message), ['Error: failed'])
    assert.equal(filtered.cursor, structured.cursor)
    const noMatch = await requestAgent(root, { version: 1, operation: 'read_logs', cursor: 0, untilId: structured.cursor, text: 'not present' }, home) as { records: unknown[]; cursor: number }
    assert.deepEqual(noMatch.records, [])
    assert.equal(noMatch.cursor, structured.cursor)
    assert.match((await requestAgent(root, { version: 2 as 1, operation: 'read_logs' }, home) as { error: string }).error, /Unsupported Agent Bridge log protocol/)
    assert.match((await requestAgent(root, { version: 1, operation: 'read_logs', limit: 101 }, home) as { error: string }).error, /between 1 and 100/)
    assert.equal((await requestAgent(root, 'stop', home)).ok, false)
    const recent = history.add('recent duplicate', 'info', Date.now())
    const tail = await cli(root, 'logs', '--tail', '1')
    assert.deepEqual(tail.records.map((record) => record.message), [recent.message])
    assert.deepEqual((await cli(root, 'logs', '--level', 'warning')).records.map((record) => record.message), ['Warning: slow'])
    assert.deepEqual((await cli(root, 'logs', '--since', '1d')).records.map((record) => record.message), ['line [link]', 'recent duplicate'])
    assert.throws(() => parseLogsArguments(['--tail', '0'], root), /1 to 2000/)
    assert.throws(() => parseLogsArguments(['--level', 'verbose'], root), /info, warning, or error/)
  }
  assert.equal((await cli(join(home, 'a'), 'refresh', 'lib/ui.dart')).performedMode, 'reload')
  assert.equal((await requestAgent(join(home, 'a'), { version: 1, operation: 'refresh', mode: 'reload', paths: ['lib/ui.dart'], fileVersion: 'lib/ui.dart:hash' }, home) as { performedMode: string }).performedMode, 'reload')
  assert.equal((await cli(join(home, 'b'), 'restart')).performedMode, 'restart')
  assert.deepEqual(calls, [['a', false], ['a', false], ['b', true]])
  const followIds: number[] = []
  let doneReason = ''
  await new Promise<void>((resolve) => {
    followLogs({ project: join(home, 'a'), json: false, follow: true }, (event) => {
      if (event.type === 'data') followIds.push(event.record.id)
      if (event.type === 'done') { doneReason = event.reason; resolve() }
      return true
    })
    finish()
  })
  assert.equal(new Set(followIds).size, followIds.length)
  assert.match(doneReason, /No managed Flutter session|ended|observation stopped/)
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal((await requestAgent(join(home, 'a'), 'status', home)).code, 'no_session')
})
