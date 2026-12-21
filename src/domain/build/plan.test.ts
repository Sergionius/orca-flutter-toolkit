import assert from 'node:assert/strict'
import test from 'node:test'
import { buildArguments } from './plan.ts'
import { artifactDirectory, buildTarget, buildTargets } from './targets.ts'
import { rememberBuild } from './history.ts'

test('build arguments keep build options and reject run-only arguments', () => {
  assert.deepEqual(buildArguments({
    targetCommand: 'apk',
    mode: 'release',
    fvm: true,
    launchArguments: ['--flavor', 'demo', '--target=lib/main.dart', '--dart-define=MODE=prod', '--build-name', '1.2.3', '--build-number=7', '-d', 'iphone', '--debug', '--no-dds']
  }), ['flutter', 'build', 'apk', '--release', '--flavor', 'demo', '--target=lib/main.dart', '--dart-define=MODE=prod', '--build-name', '1.2.3', '--build-number=7'])
  assert.throws(() => buildArguments({ targetCommand: 'apk', mode: 'debug', fvm: false, launchArguments: ['--flavor'] }), /Missing value/)
})

test('target rules and artifact paths are pure and host-explicit', () => {
  assert.deepEqual(buildTargets('linux').map(({ target }) => target), ['apk', 'aab', 'web', 'linux'])
  assert.equal(artifactDirectory('linux', 'debug', buildTarget('linux', 'debug', 'linux')), 'build/linux/x64/debug/bundle')
  assert.throws(() => buildTarget('ipa', 'release', 'linux'), /macOS/)
})

test('history uses an explicit creation time and groups by package, target and mode', () => {
  const first = rememberBuild([], { target: 'apk', mode: 'debug', packageName: 'app' }, 10)
  const second = rememberBuild(first, { target: 'apk', mode: 'debug', packageName: 'other' }, 20)
  const newest = rememberBuild(second, { target: 'apk', mode: 'debug', packageName: 'app' }, 30)
  assert.deepEqual(newest.map((entry) => [entry.packageName, entry.at]), [['app', 30], ['other', 20]])
})
