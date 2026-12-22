import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { buildPlan } from './adapters/flutter/build-plan.ts'
import { LocalBuild } from './adapters/flutter/local-build.ts'
import { buildTargets } from './domain/build/targets.ts'
import { rememberBuild } from './domain/build/history.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

const ws = { path: process.cwd(), mode: 'fvm' }
const config = { program: 'lib/main demo.dart', toolArgs: ['--flavor', 'demo', '--no-dds'], args: ['--dart-define=VALUE=a b', '-d', 'chrome'], env: { STAGE: 'demo' } }

test('build-plan normalizes nullable launch configuration fields at the adapter boundary', () => {
  const plan = buildPlan({ path: '/p', mode: 'flutter' }, {
    args: [], request: null, flutterMode: null, toolArgs: null, program: null,
    deviceId: null, cwd: null, preCommand: null, env: null
  }, 'web', 'release', 'linux', () => true)
  assert.deepEqual(plan.argv, ['build', 'web', '--release'])
  assert.equal(plan.preCommand, undefined)
})

test('APK, AAB and IPA are local Flutter builds and keep config but not run flags', () => {
  for (const [target, command] of [['apk', 'apk'], ['aab', 'appbundle'], ['ipa', 'ipa']]) {
    const mode = target === 'apk' ? 'debug' : 'release'
    const plan = buildPlan(ws, config, target, mode, 'darwin')
    assert.equal(plan.file, 'fvm')
    assert.deepEqual(plan.argv, ['flutter', 'build', command, `--${mode}`, '--flavor', 'demo', '--dart-define=VALUE=a b', '--target', config.program])
    assert.deepEqual(plan.env, config.env)
  }
  assert.throws(() => buildPlan(ws, config, 'ipa', 'release', 'linux'), /macOS/)
  assert.throws(() => buildPlan(ws, config, 'aab', 'debug'), /release/)
  assert.throws(() => buildPlan(ws, config, 'publish', 'release'), /Invalid/)
})

function fake() { return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() }) }

test('failed preparation does not launch a build and cancellation never reports success', async () => {
  const plan = buildPlan(ws, { ...config, preCommand: 'prepare' }, 'apk', 'debug')
  for (const cancel of [true, false]) {
    const children = []
    const job = new LocalBuild(plan, () => {}, () => { const proc = fake(); children.push(proc); return proc })
    job.start()
    children[0].emit('close', cancel ? 0 : 1)
    if (cancel) {
      assert.equal(children.length, 2)
      job.cancel()
      children[1].emit('close', 0)
    } else assert.equal(children.length, 1)
    assert.equal((await job.finished).state, cancel ? 'cancelled' : 'failed')
    assert.equal(job.snapshot().directory, null)
  }
})

test('every Flutter target is offered where it can run, with the modes it takes and the folder it needs', () => {
  assert.deepEqual(buildTargets('darwin').map((t) => t.target), ['apk', 'aab', 'ipa', 'ios', 'web', 'macos'])
  assert.deepEqual(buildTargets('linux').map((t) => t.target), ['apk', 'aab', 'web', 'linux'])
  assert.deepEqual(buildTargets('win32').map((t) => t.target), ['apk', 'aab', 'web', 'windows'])
  assert.deepEqual(buildTargets('darwin').find((t) => t.target === 'aab'), { target: 'aab', modes: ['release'] })
  const ws = { path: '/p', mode: 'flutter' }
  const exists = (path) => path.endsWith('/web')
  assert.throws(() => buildPlan(ws, { args: [] }, 'web', 'debug', 'linux', exists), /WEB builds take release mode/)
  assert.throws(() => buildPlan(ws, { args: [] }, 'ipa', 'release', 'linux', exists), /IPA builds need macOS/)
  assert.throws(() => buildPlan(ws, { args: [] }, 'macos', 'release', 'darwin', exists), /Enable macos for this project first/)
  assert.deepEqual(buildPlan(ws, { args: [] }, 'web', 'release', 'linux', exists).argv, ['build', 'web', '--release'])
  assert.equal(buildPlan(ws, { args: [] }, 'web', 'release', 'linux', exists).directory, 'build/web')
  assert.equal(buildPlan(ws, { args: [] }, 'linux', 'debug', 'linux', () => true).directory, 'build/linux/x64/debug/bundle')
  assert.equal(buildPlan(ws, { args: [] }, 'windows', 'debug', 'win32', () => true).directory, 'build/windows/x64/runner/Debug')
  assert.equal(buildPlan(ws, { args: [] }, 'windows', 'release', 'win32', () => true).directory, 'build/windows/x64/runner/Release')
  assert.equal(buildPlan(ws, { args: [] }, 'macos', 'release', 'darwin', () => true).directory, 'build/macos/Build/Products/Release')
  assert.throws(() => buildPlan(ws, { args: [] }, 'appbundle', 'release'), /Invalid build target/)
})

test('the build history keeps the newest builds per target and mode, bounded', () => {
  let history = []
  for (const [target, mode, at] of [['apk', 'debug', 1], ['aab', 'release', 2], ['apk', 'debug', 3], ['web', 'release', 4]]) history = rememberBuild(history, { target, mode, at, state: 'success' })
  assert.deepEqual(history.map((h) => [h.target, h.mode, h.at]), [['web', 'release', 4], ['apk', 'debug', 3], ['aab', 'release', 2]])
  assert.equal(rememberBuild(history, { state: 'failed' }), history, 'an entry without a target is ignored')
  const many = Array.from({ length: 15 }, (_, i) => ({ target: 'apk', mode: i % 2 ? 'debug' : 'release', at: i }))
  assert.equal(many.reduce((h, e) => rememberBuild(h, e), []).length, 2, 'one entry per target and mode')
})

test('successful builds remember an existing package-local output directory, never a link outside', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'build-output-'))
  const outside = mkdtempSync(join(tmpdir(), 'build-external-'))
  t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }) })
  mkdirSync(join(root, 'build'), { recursive: true })
  const plan = buildPlan({ path: root, mode: 'flutter' }, { args: [] }, 'web', 'release', 'linux', () => true)
  const children = []
  const start = () => { const proc = fake(); children.push(proc); return proc }
  mkdirSync(join(root, 'build/web'))
  const good = new LocalBuild(plan, () => {}, start)
  good.start()
  children[0].emit('close', 0)
  assert.equal((await good.finished).directory, join(root, 'build/web'))
  rmSync(join(root, 'build/web'), { recursive: true })
  symlinkSync(outside, join(root, 'build/web'))
  const linked = new LocalBuild(plan, () => {}, start)
  linked.start()
  children[1].emit('close', 0)
  assert.equal((await linked.finished).directory, null)
})

test('a pre-launch task that never ends is stopped and reported', async () => {
  const plan = buildPlan(ws, { ...config, preCommand: 'sleep 1000' }, 'apk', 'debug')
  const children = []
  const job = new LocalBuild(plan, () => {}, () => { const proc = fake(); proc.pid = 4242; children.push(proc); return proc }, 20)
  job.start()
  assert.equal(children.length, 1)
  await new Promise((resolve) => setTimeout(resolve, 40))
  children[0].emit('close', null)
  await job.finished
  assert.equal(job.snapshot().state, 'failed')
  assert.match(job.snapshot().logs.at(-1), /timed out after 10 minutes/)
  assert.equal(children.length, 1, 'Flutter itself never starts')
})
