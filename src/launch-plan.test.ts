import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { launchPlan } from './adapters/flutter/launch-plan.ts'
import { launchConfigurations } from './domain/configuration/document.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

function plan(fields, path = process.cwd(), args = 'run', sdkPath = '') {
  const [config] = launchConfigurations(JSON.stringify({ configurations: [{ name: 'test', type: 'dart', ...fields }] }))
  return launchPlan(config, { path }, { args, mode: args === 'run --release' ? 'release' : 'debug' }, { id: 'ios' }, 'flutter', sdkPath)
}

test('launch command reaches a stand-in flutter process with cwd, env and literal arguments', { skip: process.platform === 'win32' }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'flutter test '))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(join(root, 'mobile'))
  writeFileSync(join(root, 'flutter'), '#!/bin/sh\nprintf "%s\\n" "$LABEL" "$PWD" "$@"\n', { mode: 0o755 })
  const fields = {
    cwd: '${workspaceFolder}/mobile', program: 'lib/main dev.dart', env: { LABEL: "it's $(false)" },
    toolArgs: ['--flavor', 'dev'], args: ['--dart-define=NAME=a b'], deviceId: 'chrome', flutterMode: 'profile'
  }
  const { file, argv, cwd, env, mode } = plan(fields, root)
  const result = execFileSync(file, argv, { cwd, env: { ...env, PATH: `${root}:${process.env.PATH}` }, encoding: 'utf8' })
  assert.equal(mode, 'profile')
  assert.deepEqual(result.trim().split('\n'), [fields.env.LABEL, realpathSync(join(root, 'mobile')), 'run', '--machine', '--profile', '--flavor', 'dev', '--dart-define=NAME=a b', '--target', fields.program, '-d', 'chrome'])
})

test('an explicit SDK with spaces is passed as one executable, not split on spaces', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'flutter path '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sdk = join(root, 'My Flutter SDK')
  mkdirSync(join(sdk, 'bin'), { recursive: true })
  writeFileSync(join(sdk, 'bin', 'flutter'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
  writeFileSync(join(sdk, 'bin', 'dart'), '', { mode: 0o755 })
  const actual = plan({ args: ['--flavor', 'a b'] }, root, 'run', sdk)
  assert.equal(actual.file, join(sdk, 'bin', 'flutter'))
  assert.deepEqual(execFileSync(actual.file, actual.argv, { encoding: 'utf8' }).trim().split('\n'), ['run', '--machine', '--flavor', 'a b', '-d', 'ios'])
})

test('explicit flags win, and attach does not inherit the run target', () => {
  assert.deepEqual(plan({ args: ['-d', 'macos', '--target=a.dart'], program: 'b.dart', deviceId: 'chrome', flutterMode: 'profile' }, process.cwd(), 'run --release').argv, ['run', '--machine', '--release', '-d', 'macos', '--target=a.dart'])
  assert.deepEqual(plan({ request: 'attach', program: 'lib/main.dart' }).argv, ['attach', '--machine', '-d', 'ios'])
})

test('rejects invalid values and paths leaving the workspace', (t) => {
  assert.throws(() => plan({ args: ['a\nb'] }), /terminal argument/)
  assert.throws(() => plan({ program: '${command:pick}' }), /Unsupported launch variable/)
  assert.throws(() => plan({ deviceId: 'a; b' }), /deviceId/)
  assert.throws(() => plan({ env: { 'bad key': 'x' } }), /variable name/)
  assert.throws(() => plan({ cwd: '..' }), /inside the workspace/)
  const root = mkdtempSync(join(tmpdir(), 'launch-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  symlinkSync(tmpdir(), join(root, 'outside'), 'junction')
  assert.throws(() => plan({ cwd: 'outside' }, root), /inside the workspace/)
})
