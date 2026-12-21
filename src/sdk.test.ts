import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dartCommand, findFvmRoot, flutterCommand, sdkInvocation, sdkRoot } from './adapters/flutter/sdk.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

function project(setup) {
  const root = mkdtempSync(join(tmpdir(), 'orca-flutter-'))
  setup(root)
  return root
}

test('plain project uses flutter', () => {
  const root = project(() => {})
  assert.match(flutterCommand(root), /flutter'?$/)
  rmSync(root, { recursive: true })
})

test('.fvmrc in the project uses fvm flutter', () => {
  const root = project((r) => writeFileSync(join(r, '.fvmrc'), '{"flutter":"stable"}'))
  assert.equal(flutterCommand(root), 'fvm flutter')
  rmSync(root, { recursive: true })
})

test('legacy .fvm/fvm_config.json is detected', () => {
  const root = project((r) => {
    mkdirSync(join(r, '.fvm'))
    writeFileSync(join(r, '.fvm', 'fvm_config.json'), '{}')
  })
  assert.equal(flutterCommand(root), 'fvm flutter')
  rmSync(root, { recursive: true })
})

test('a monorepo package inherits the root pin', () => {
  const root = project((r) => {
    writeFileSync(join(r, '.fvmrc'), '{}')
    mkdirSync(join(r, 'packages', 'shared'), { recursive: true })
  })
  const pkg = join(root, 'packages', 'shared')
  assert.equal(findFvmRoot(pkg), root)
  assert.equal(flutterCommand(pkg), 'fvm flutter')
  rmSync(root, { recursive: true })
})

test('no directory falls back to flutter', () => {
  assert.match(flutterCommand(null), /flutter'?$/)
})

test('sdkMode overrides the detection for flutter and dart', () => {
  const plain = project(() => {})
  const pinned = project((r) => writeFileSync(join(r, '.fvmrc'), '{}'))
  assert.equal(flutterCommand(plain, 'fvm'), 'fvm flutter')
  assert.equal(dartCommand(plain, 'fvm'), 'fvm dart')
  assert.match(flutterCommand(pinned, 'flutter'), /flutter'?$/)
  assert.match(dartCommand(pinned, 'flutter'), /dart'?$/)
  assert.equal(dartCommand(pinned), 'fvm dart')
  assert.match(dartCommand(plain, 'auto'), /dart'?$/)
  rmSync(plain, { recursive: true })
  rmSync(pinned, { recursive: true })
})

test('GUI worker without Flutter on PATH finds a conventional local SDK and preserves spaces in argv', (t) => {
  const home = project(() => {})
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'development', 'flutter')
  mkdirSync(join(root, 'bin'), { recursive: true })
  writeFileSync(join(root, 'bin', 'flutter'), '')
  writeFileSync(join(root, 'bin', 'dart'), '')
  assert.equal(sdkRoot('', { PATH: '/usr/bin' }, home), root)
  assert.deepEqual(sdkInvocation('flutter', null, 'flutter', '', { PATH: '/usr/bin' }, home), { file: join(root, 'bin', 'flutter'), prefix: [] })
  const spaced = join(home, 'SDK with spaces')
  mkdirSync(join(spaced, 'bin'), { recursive: true })
  writeFileSync(join(spaced, 'bin', 'flutter'), '')
  writeFileSync(join(spaced, 'bin', 'dart'), '')
  assert.deepEqual(sdkInvocation('dart', null, 'flutter', spaced, { PATH: '/usr/bin' }, home), { file: join(spaced, 'bin', 'dart'), prefix: [] })
  assert.equal(sdkRoot('~/SDK with spaces', {}, home), spaced)
  assert.throws(() => sdkRoot(join(home, 'wrong'), {}, home), /not a Flutter SDK/)
  assert.throws(() => sdkRoot('relative/path', {}, home), /absolute/)
  assert.throws(() => sdkInvocation('flutter', null, 'flutter', '', { PATH: '' }, join(home, 'none')), /Flutter SDK not found/)
})
