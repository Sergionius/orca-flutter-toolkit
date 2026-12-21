import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { TestRun } from './adapters/flutter/test-run.ts'
import { findTestFiles } from './adapters/node/test-files.ts'
import { createTestModel } from './domain/testing/model.ts'
import { parseCoverage as parseLcov } from './domain/testing/coverage.ts'
import { testPlan } from './domain/testing/plan.ts'

const EVENTS = readFileSync(new URL('./tests.fixture.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean)
const LCOV = readFileSync(new URL('./tests.lcov.fixture', import.meta.url), 'utf8')
const ROOT = '/project'

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'tests-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('test files come from test/ and integration_test/, skipping generated and linked directories', (t) => {
  const root = project(t)
  for (const dir of ['test', 'test/unit', 'integration_test', 'test/.dart_tool', 'test/build', 'lib']) mkdirSync(join(root, dir), { recursive: true })
  for (const file of ['test/b_test.dart', 'test/unit/a_test.dart', 'integration_test/app_test.dart', 'test/.dart_tool/x_test.dart', 'test/build/y_test.dart', 'lib/main.dart', 'test/helper.dart']) {
    writeFileSync(join(root, file), '')
  }
  symlinkSync(join(root, 'lib'), join(root, 'test', 'linked'))
  writeFileSync(join(root, 'test', 'linked', 'l_test.dart'), '')
  assert.deepEqual(findTestFiles(root), ['test/b_test.dart', 'test/unit/a_test.dart', 'integration_test/app_test.dart'])
  assert.deepEqual(findTestFiles(join(root, 'lib')), [])
})

test('a test run takes files, a name or the failed tests, and coverage or a device only where they apply', () => {
  assert.deepEqual(testPlan({ files: ['test/a_test.dart'], name: 'counter starts at zero' }), {
    file: 'flutter', argv: ['test', '--machine', '--plain-name', 'counter starts at zero', 'test/a_test.dart'],
    coverage: null, scope: { name: 'counter starts at zero', files: ['test/a_test.dart'], failed: null, coverage: false, device: null }
  })
  assert.deepEqual(testPlan({ failed: ['a (x)', 'b|c'] }).argv.slice(0, 5), ['test', '--machine', '--name', 'a \\(x\\)|b\\|c'])
  assert.deepEqual(testPlan({ coverage: true }).argv, ['test', '--machine', '--coverage', '--coverage-path=.dart_tool/flutter_toolkit/coverage.lcov'])
  assert.deepEqual(testPlan({ files: ['integration_test/app_test.dart'], device: 'emulator-5554' }).argv, ['test', '--machine', 'integration_test/app_test.dart', '-d', 'emulator-5554'])
  assert.equal(testPlan({ sdk: 'fvm flutter' }).file, 'fvm')
  assert.deepEqual(testPlan({ sdk: 'fvm flutter' }).argv.slice(0, 2), ['flutter', 'test'])
  assert.deepEqual(testPlan({ sdk: { file: '/Flutter SDK/bin/flutter', prefix: [] } }).file, '/Flutter SDK/bin/flutter')
  assert.throws(() => testPlan({ files: ['/abs_test.dart'] }), /Invalid test file list/)
  assert.throws(() => testPlan({ files: ['../x_test.dart'] }), /Invalid test file list/)
  assert.throws(() => testPlan({ name: 'two\nlines' }), /Invalid test name/)
  assert.throws(() => testPlan({ files: ['test/a_test.dart'], device: 'ios' }), /only used for integration_test/)
})

test('the reporter output becomes a tree with results, messages and a summary', () => {
  const model = createTestModel()
  for (const line of EVENTS) model.handle(JSON.parse(line))
  const tree = model.tree(ROOT)
  assert.equal(tree.length, 1)
  const file = tree[0]
  assert.equal(file.name, 'test/widget_test.dart')
  assert.equal(file.children.length, 2, 'the top-level group of the file is folded into the file')
  const [group, top] = file.children
  assert.equal(group.kind, 'group')
  assert.equal(group.name, 'counter')
  assert.equal(group.fullName, 'counter')
  assert.equal(group.file, 'test/widget_test.dart')
  assert.equal(group.line, 5)
  assert.deepEqual(group.children.map((c) => [c.kind, c.name, c.state]), [
    ['test', 'counter starts at zero', 'passed'],
    ['test', 'counter fails on purpose', 'failed'],
    ['test', 'counter skipped', 'skipped']
  ])
  assert.equal(group.children[1].error, 'Expected: <2>\n  Actual: <1>\n')
  assert.match(group.children[1].stack, /widget_test\.dart 7:35/)
  assert.equal(group.children[1].file, 'test/widget_test.dart')
  assert.equal(group.children[1].line, 7)
  assert.deepEqual(group.children[2].prints, [{ kind: 'skip', text: 'Skip: later' }])
  assert.equal(top.kind, 'test')
  assert.equal(top.state, 'passed')
  assert.deepEqual(top.prints, [{ kind: 'print', text: 'hello from test' }])
  assert.deepEqual(model.summary(), { total: 4, passed: 2, failed: 1, skipped: 1, running: 0, time: 8229 })
  assert.deepEqual(model.failed(), ['counter fails on purpose'])
  assert.equal(model.done().success, false)
  assert.equal(JSON.stringify(tree).includes('loading '), false, 'the loading pseudo-test stays out')
})

test('LCOV becomes per-file and total line coverage', () => {
  const report = parseLcov(LCOV)
  assert.deepEqual(report.files, [{ path: 'lib/main.dart', lines: 4, hit: 1, percent: 25 }])
  assert.equal(report.percent, 25)
  assert.deepEqual(parseLcov('').files, [])
  assert.equal(parseLcov('SF:a.dart\nLF:0\nLH:0\n').percent, null, 'no instrumented lines is no data, not 0 %')
  assert.equal(parseLcov('SF:a.dart\n').percent, null)
})

function child(lines) {
  const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), sent: [] })
  proc.stdin.on('data', (data) => proc.sent.push(...String(data).split('\n').filter(Boolean)))
  proc.emitLines = (lines) => { for (const line of lines) proc.stdout.write(`${line}\n`) }
  proc.close = (code = 0) => proc.emit('close', code)
  return proc
}

test('a test run streams the tree, ends passed or failed and reports output that is not JSON', async (t) => {
  const root = project(t)
  const children = []
  const run = new TestRun(testPlan({}), { root, notify() {}, start: () => { const proc = child(); children.push(proc); return proc } })
  run.start()
  const proc = children[0]
  proc.emitLines(EVENTS.slice(0, 9))
  proc.stderr.write('Running tests…\n')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(run.snapshot().summary.running, 1)
  proc.emitLines(EVENTS.slice(9))
  proc.close(1)
  const result = await run.finished
  assert.equal(result.state, 'failed')
  assert.equal(result.summary.failed, 1)
  assert.deepEqual(result.failed, ['counter fails on purpose'])
  assert.ok(result.logs.includes('Running tests…'))
  assert.equal(result.logs.some((line) => line.startsWith('[{')), false, 'daemon-style arrays are not shown as output')
  assert.equal(result.coverage, null)
})

test('a cancelled run never reports coverage or success, and a coverage run reads the LCOV file', async (t) => {
  const root = project(t)
  mkdirSync(join(root, '.dart_tool/flutter_toolkit'), { recursive: true })
  writeFileSync(join(root, '.dart_tool/flutter_toolkit/coverage.lcov'), LCOV)
  let proc
  const cancelled = new TestRun(testPlan({ coverage: true }), { root, notify() {}, start: () => (proc = child()) })
  cancelled.start()
  proc.emitLines(EVENTS.slice(0, 8))
  cancelled.cancel()
  assert.equal(cancelled.snapshot().state, 'cancelling')
  proc.close(null)
  assert.equal((await cancelled.finished).state, 'cancelled')
  assert.equal(cancelled.snapshot().coverage, null, 'a cancelled run keeps no coverage')
  const finished = new TestRun(testPlan({ coverage: true, name: 'counter' }), { root, notify() {}, start: () => (proc = child()) })
  finished.start()
  proc.emitLines(EVENTS)
  writeFileSync(join(root, '.dart_tool/flutter_toolkit/coverage.lcov'), LCOV) // what flutter does before it exits
  proc.close(0)
  const result = await finished.finished
  assert.equal(result.state, 'failed', 'the recorded run has one failing test')
  assert.deepEqual(result.coverage.files.map((f) => f.path), ['lib/main.dart'])
  assert.equal(result.coverage.percent, 25)
  assert.deepEqual(result.scope, { name: 'counter', files: null, failed: 0, coverage: true, device: null })
  const broken = new TestRun(testPlan({}), { root, notify() {}, start: () => { throw new Error('spawn failed') } })
  broken.start()
  assert.equal((await broken.finished).state, 'failed')
  assert.match(broken.snapshot().logs.at(-1), /spawn failed/)
})

test('a coverage run removes the previous report first, so a run that dies before writing shows none', async (t) => {
  const root = project(t)
  mkdirSync(join(root, '.dart_tool/flutter_toolkit'), { recursive: true })
  const report = join(root, '.dart_tool/flutter_toolkit/coverage.lcov')
  writeFileSync(report, LCOV)
  let proc
  const run = new TestRun(testPlan({ coverage: true }), { root, notify() {}, start: () => (proc = child()) })
  run.start()
  assert.equal(existsSync(report), false, 'the old report is gone before the process starts')
  proc.close(1)
  const result = await run.finished
  assert.equal(result.state, 'failed')
  assert.equal(result.coverage, null)
})
