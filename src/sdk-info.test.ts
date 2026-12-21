import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fvmPin, parseSdkVersion } from './adapters/flutter/sdk.ts'

// Recorded verbatim from `flutter --version --machine` (Flutter 3.50.1).
const MACHINE_OUTPUT = `{
  "frameworkVersion": "3.50.1",
  "channel": "stable",
  "repositoryUrl": "https://github.com/flutter/flutter.git",
  "frameworkRevision": "ae9b586f34a8443573f82ef57c3bf914a908cbf7",
  "frameworkCommitDate": "2026-11-18 17:01:07 -0800",
  "engineRevision": "4d35714800b9266b6693a58e1225ecd7e9e45ed7",
  "dartSdkVersion": "3.14.0",
  "devToolsVersion": "2.61.0",
  "flutterVersion": "3.50.1",
  "flutterRoot": "/Users/example/development/flutter"
}`

test('sdk versions come from the machine answer, warnings included', () => {
  const sdk = parseSdkVersion(MACHINE_OUTPUT)
  assert.equal(sdk.frameworkVersion, '3.50.1')
  assert.equal(sdk.channel, 'stable')
  assert.equal(sdk.dartSdkVersion, '3.14.0')
  assert.equal(sdk.devToolsVersion, '2.61.0')
  assert.equal(sdk.flutterRoot, '/Users/example/development/flutter')
  // Tool output sometimes prints warnings before the JSON; only the answer is parsed.
  const noisy = parseSdkVersion(`Downloading tooling...\n${MACHINE_OUTPUT}`)
  assert.equal(noisy.frameworkVersion, '3.50.1')
  // Older spellings still resolve.
  const legacy = parseSdkVersion('{"flutterVersion":"3.7.0","dartSdkVersion":"2.19.0"}')
  assert.equal(legacy.frameworkVersion, '3.7.0')
  assert.equal(legacy.channel, null)
  assert.equal(parseSdkVersion('not json'), null)
  assert.equal(parseSdkVersion('[]'), null)
  assert.equal(parseSdkVersion(''), null)
  assert.equal(parseSdkVersion(undefined), null)
})

test('fvm pins are read from .fvmrc and the legacy config, or reported absent', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sdk-info-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.deepEqual(fvmPin(root), { pinned: false, version: null, root: null })
  writeFileSync(join(root, '.fvmrc'), '{"flutter":"3.35.0"}')
  assert.deepEqual(fvmPin(root), { pinned: true, version: '3.35.0', root })
  writeFileSync(join(root, '.fvmrc'), '{}')
  assert.deepEqual(fvmPin(root), { pinned: true, version: null, root })
  rmSync(join(root, '.fvmrc'))
  mkdirSync(join(root, '.fvm'), { recursive: true })
  writeFileSync(join(root, '.fvm', 'fvm_config.json'), '{"flutterSdkVersion":"3.29.2"}')
  assert.deepEqual(fvmPin(root), { pinned: true, version: '3.29.2', root })
  // A broken pin file still counts as pinned; only the version stays unknown.
  writeFileSync(join(root, '.fvm', 'fvm_config.json'), 'not json')
  assert.deepEqual(fvmPin(root), { pinned: true, version: null, root })
})

test('a monorepo package reports the root pin', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sdk-info-mono-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, '.fvmrc'), '{"flutter":"stable"}')
  mkdirSync(join(root, 'packages', 'shared'), { recursive: true })
  const pin = fvmPin(join(root, 'packages', 'shared'))
  assert.equal(pin.pinned, true)
  assert.equal(pin.version, 'stable')
  assert.equal(pin.root, root)
})
