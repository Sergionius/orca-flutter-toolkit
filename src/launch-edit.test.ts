import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApplication } from './composition.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'launch-edit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'pubspec.yaml'), 'dependencies:\n  flutter:\n    sdk: flutter\n')
  const saved = new Map()
  const orca = {
    storage: { get: async (key) => saved.get(key), set: async (key, value) => saved.set(key, value) },
    settings: { get: async (key) => key === 'sdkMode' ? 'flutter' : undefined },
    host: { call: async (method) => ({
      'workspace.readContext': { workspaceId: 'A' }, 'workspace.list': { workspaces: [{ id: 'A', path: root }] }
    })[method] }
  }
  const session = createApplication(orca, () => {})
  await session.init()
  return { session, root, file: join(root, '.vscode', 'launch.json'), write: (text) => writeFileSync(join(root, '.vscode', 'launch.json'), text) }
}

const DEV = { name: 'Dev', program: 'lib/main.dart', flutterMode: 'debug', toolArgs: ['--flavor', 'dev'], env: { STAGE: 'dev' } }

test('the editor previews without writing, then creates the file and selects the new configuration', async (t) => {
  const { session, file } = await fixture(t)
  const preview = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV, dryRun: true })
  assert.equal(existsSync(file), false)
  assert.deepEqual(JSON.parse(preview.text).configurations, [{ type: 'dart', name: 'Dev', request: 'launch', ...DEV }])
  assert.equal(preview.created, true)
  const saved = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV })
  assert.equal(readFileSync(file, 'utf8'), preview.text)
  assert.equal(saved.configurations[0].toolArgs.join(' '), '--flavor dev')
  assert.deepEqual(saved.configurations[0].env, { STAGE: 'dev' })
  assert.equal(saved.text, preview.text)
  assert.equal((await session.launchConfigurations()).selected, 'Dev')
})

test('a file changed between preview and write is refused without overwriting the external change', async (t) => {
  const { session, file, write } = await fixture(t)
  const preview = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV, dryRun: true })
  mkdirSync(join(file, '..'), { recursive: true })
  const external = '{ "configurations": [{ "type": "dart", "name": "External" }] }'
  write(external)
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV }), /changed on disk/)
  assert.equal(readFileSync(file, 'utf8'), external)
  assert.equal(preview.created, true)
})

test('a file changed since the editor opened, an invalid entry and a commented file are refused until confirmed', async (t) => {
  const { session, root, file, write } = await fixture(t)
  mkdirSync(join(root, '.vscode'))
  write('{\n  // keep in sync\n  "configurations": [{ "type": "dart", "name": "Dev" }]\n}\n')
  const listed = await session.launchConfigurations()
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'B', expected: listed.text, configuration: DEV }), /Workspace changed/)
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV }), /changed on disk/)
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, configuration: { ...DEV, program: '../x.dart' } }), /Invalid launch configuration: Entry point must be a path inside the project/)
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, originalName: 'Dev', configuration: DEV }), /comments or trailing commas/)
  assert.equal(readFileSync(file, 'utf8'), listed.text)
  const preview = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, originalName: 'Dev', configuration: DEV, dryRun: true })
  assert.equal(preview.jsonc, true)
  const saved = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, originalName: 'Dev', configuration: DEV, acceptReformat: true })
  assert.equal(saved.text.includes('//'), false)
  assert.equal(saved.configurations.length, 1)
  assert.equal(saved.configurations[0].name, 'Dev')
})

test('removing the selected entry clears the selection, and a removed file is treated as new', async (t) => {
  const { session, file } = await fixture(t)
  await session.writeLaunchConfiguration({ workspaceId: 'A', expected: null, configuration: DEV })
  const text = readFileSync(file, 'utf8')
  await session.selectConfiguration('Dev', 'A')
  const removed = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: text, originalName: 'Dev', remove: true })
  assert.match(removed.message, /Removed Dev/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).configurations, [])
  assert.equal(removed.selected, null)
  assert.equal(session.snapshot().configuration, null)
  const afterRemoval = readFileSync(file, 'utf8')
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: text, originalName: 'Dev', remove: true }), /changed on disk/)
  await assert.rejects(session.writeLaunchConfiguration({ workspaceId: 'A', expected: afterRemoval, originalName: 'Dev', remove: true }), /not found/)
  rmSync(file)
  assert.equal((await session.launchConfigurations()).text, null)
})

test('a symbolic link keeps pointing at its target, which is the file that changes; no temporary file stays', async (t) => {
  const { session, root } = await fixture(t)
  mkdirSync(join(root, 'shared'))
  mkdirSync(join(root, '.vscode'))
  writeFileSync(join(root, 'shared', 'launch.json'), '{ "configurations": [{ "type": "dart", "name": "Dev" }] }')
  symlinkSync('../shared/launch.json', join(root, '.vscode', 'launch.json'))
  const listed = await session.launchConfigurations()
  assert.equal(listed.configurations[0].name, 'Dev')
  const preview = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, originalName: 'Dev', configuration: DEV, dryRun: true })
  assert.equal(preview.linked, true)
  assert.equal(preview.linkTarget, realpathSync(join(root, 'shared', 'launch.json')))
  const saved = await session.writeLaunchConfiguration({ workspaceId: 'A', expected: listed.text, originalName: 'Dev', configuration: DEV })
  assert.ok(lstatSync(join(root, '.vscode', 'launch.json')).isSymbolicLink())
  const target = readFileSync(join(root, 'shared', 'launch.json'), 'utf8')
  assert.match(target, /"name": "Dev"/)
  assert.equal(saved.text, target)
  assert.deepEqual(readdirSync(join(root, 'shared')), ['launch.json'])
  assert.deepEqual(readdirSync(join(root, '.vscode')), ['launch.json'])
})

test('release checks read the focused package and refuse another workspace', async (t) => {
  const { session, root } = await fixture(t)
  mkdirSync(join(root, 'android', 'app'), { recursive: true })
  writeFileSync(join(root, 'android', 'app', 'build.gradle.kts'), 'buildTypes { release { signingConfig = signingConfigs.getByName("debug") } }')
  const checks = await session.releaseChecks('aab')
  assert.equal(checks.workspaceId, 'A')
  assert.deepEqual([checks.checks[0].platform, checks.checks[0].level], ['android', 'error'])
  assert.deepEqual((await session.releaseChecks('apk')).checks[0].level, 'error')
  assert.deepEqual((await session.releaseChecks('web')).checks, [])
  await assert.rejects(session.releaseChecks('aab', 'B'), /Workspace changed/)
})
