import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { discoverFlutterProjects, discoverProjectNames } from './adapters/node/project-discovery.ts'
const flutterProjects = discoverFlutterProjects
const flutterProjectNames = discoverProjectNames
import { createProjectsService } from './application/projects/service.ts'
import { workspaceCommand } from './adapters/orca/terminal.ts'

test('project service preserves Problems file opening and IDE actions', async () => {
  const opened: string[] = []
  const xcode: string[] = []
  const androidStudio: string[] = []
  const service = createProjectsService({
    workspace: async () => ({ id: 'ws', path: '/workspace/app', workspaceRoot: '/workspace', flutter: 'flutter', dart: 'dart' }),
    run: async () => ({ stdout: '{"android-studio-dir":"/opt/android-studio"}' }),
    terminal: async () => '', command: async () => '',
    openFile: async (_id, absolute, relative) => opened.push(`${absolute}|${relative}`),
    project: () => ({ present: [], extensions: [] }),
    exists: (path) => path === '/workspace/app/ios/Runner.xcworkspace' || path === '/workspace/app/android',
    folders: () => [],
    isFlutterProject: () => false,
    openXcode: async (path) => xcode.push(path),
    openAndroidStudio: async (dir, android, platform) => androidStudio.push(`${dir}|${android}|${platform}`),
    platform: 'darwin'
  })

  assert.equal(await service.openFile('lib/main.dart'), 'Opened lib/main.dart')
  assert.deepEqual(opened, ['/workspace/app/lib/main.dart|lib/main.dart'])
  assert.equal(await service.openInXcode(), 'Opened ios/Runner.xcworkspace')
  assert.deepEqual(xcode, ['/workspace/app/ios/Runner.xcworkspace'])
  assert.equal(await service.openInAndroidStudio(), 'Opened android in Android Studio')
  assert.deepEqual(androidStudio, ['/opt/android-studio|/workspace/app/android|darwin'])
})

test('runCommand selects only the workspace Flutter or Dart executable', async () => {
  const terminals: unknown[] = []
  const service = createProjectsService({
    workspace: async () => ({ id: 'ws', path: '/workspace/app', workspaceRoot: '/workspace', flutter: 'fvm flutter', dart: 'fvm dart' }),
    run: async () => ({ stdout: '' }),
    terminal: async () => '',
    command: async (request) => { terminals.push(request); return 'terminal' },
    openFile: async () => {}, project: () => ({ present: [], extensions: [] }),
    exists: () => false, folders: () => [], isFlutterProject: () => false,
    openXcode: async () => {}, openAndroidStudio: async () => {}, platform: 'darwin'
  })

  assert.equal(await service.runCommand({ tool: 'flutter', title: 'Flutter: Test', args: 'test', enter: false }), 'terminal')
  assert.deepEqual(terminals, [{ workspaceId: 'ws', workspaceRoot: '/workspace', path: '/workspace/app', title: 'Flutter: Test', tool: 'fvm flutter', args: 'test', enter: false }])
  await assert.rejects(service.runCommand({ tool: 'node', title: 'Node', args: 'script' }), /Unknown project tool/)
  assert.equal(workspaceCommand({ workspaceId: 'ws', workspaceRoot: '/workspace', path: '/workspace/my app', title: 'Test', tool: 'flutter', args: 'test' }), "cd '/workspace/my app' && flutter test")
  assert.equal(workspaceCommand({ workspaceId: 'ws', workspaceRoot: '/workspace', path: '/workspace', title: 'Test', tool: 'fvm flutter', args: 'test' }), 'fvm flutter test')
})

test('enablePlatform does not fall back to a terminal after context changes', async () => {
  let current = true
  let release!: () => void
  const config = new Promise<void>((resolve) => { release = resolve })
  let terminals = 0
  const service = createProjectsService({
    workspace: async () => ({ id: 'ws', path: '/workspace/app', workspaceRoot: '/workspace', flutter: 'flutter', dart: 'dart' }),
    run: async () => { await config; return { stdout: '{}' } },
    terminal: async () => { terminals++; return '' }, command: async () => '', openFile: async () => {}, project: () => ({ present: [], extensions: [] }),
    exists: () => false, folders: () => [], isFlutterProject: () => false, openXcode: async () => {}, openAndroidStudio: async () => {}, platform: 'darwin'
  })
  const request = service.enablePlatform('ios', { workspaceId: 'ws', isCurrent: () => current })
  current = false
  release()
  await assert.rejects(request, /Workspace changed/)
  assert.equal(terminals, 0)
})

test('discovery ignores pure Dart, generated packages and links; nested apps precede libraries', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'projects-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  function add(name, dependency) {
    mkdirSync(join(root, name, 'lib'), { recursive: true })
    writeFileSync(join(root, name, 'pubspec.yaml'), `name: test\ndependencies:\n  flutter: ${dependency}\n`)
  }
  add('.', '^1.0.0')
  add('build/gen', '{sdk: flutter}')
  symlinkSync(join(root, 'build/gen'), join(root, 'linked'), 'junction')
  assert.deepEqual(await flutterProjects(root), [])
  add('packages/ui', '{ sdk: flutter }')
  add('apps/mobile', '\n    sdk: "flutter" # local')
  writeFileSync(join(root, 'apps/mobile/lib/main.dart'), '')
  assert.deepEqual(await flutterProjects(root), [join('apps', 'mobile'), join('packages', 'ui')])
})

test('package labels use the pubspec name; an absent or invalid name falls back to the path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'projects-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(join(root, 'packages', 'shared'), { recursive: true })
  writeFileSync(join(root, 'pubspec.yaml'), 'name: panavto_app # actual package name\n')
  writeFileSync(join(root, 'packages', 'shared', 'pubspec.yaml'), 'name: "shared_widgets"\n')
  assert.deepEqual(await flutterProjectNames(root, ['.', 'packages/shared']), { '.': 'panavto_app', 'packages/shared': 'shared_widgets' })
  writeFileSync(join(root, 'pubspec.yaml'), 'description: no name\n  name: nested_field\n')
  assert.equal((await flutterProjectNames(root, ['.']))['.'], basename(root))
})
