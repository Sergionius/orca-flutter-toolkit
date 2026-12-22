import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApplication } from './composition.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

test('workspace switches isolate stored devices, launch selections, commands and visible runs', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orca-workspaces-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspaces = ['A', 'B'].map((id) => ({ id, path: join(root, id) }))
  for (const { id, path } of workspaces) {
    mkdirSync(join(path, '.vscode'), { recursive: true })
    if (id === 'B') mkdirSync(join(path, 'web'))
    writeFileSync(join(path, 'pubspec.yaml'), `name: workspace_${id.toLowerCase()}\ndependencies:\n  flutter:\n    sdk: flutter\n`)
    writeFileSync(join(path, '.vscode/launch.json'), JSON.stringify({ configurations: [{ name: id, type: 'dart', args: ['--flavor', id] }] }))
  }
  let workspaceId = 'A'
  const saved = new Map([['workspacePreferences', { A: { device: { id: 'ios', name: 'iPhone' } }, B: { device: { id: 'chrome', name: 'Chrome' } } }]])
  const orca = {
    storage: { get: async (key) => saved.get(key), set: async (key, value) => saved.set(key, value) },
    settings: { get: async (key) => key === 'sdkMode' ? 'path' : undefined },
    host: { call: async (method) => ({
      'workspace.readContext': { workspaceId }, 'workspace.list': { workspaces },
      'terminal.create': { terminalId: 'term' }, 'terminal.focus': {}
    })[method] }
  }
  const s = createApplication(orca, () => {}, { spawnFlutter: (file, argv) => {
    assert.deepEqual(argv, ['run', '--machine', '--flavor', 'B', '-d', 'chrome'])
    return Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
  } })
  await s.init()
  assert.equal(s.snapshot().projectNames['.'], 'workspace_a')
  await s.selectConfiguration('A', 'A')
  s.focus(workspaceId = 'B')
  assert.equal(s.snapshot().configuration, null)
  assert.equal(s.snapshot().device.id, 'chrome')
  await assert.rejects(s.selectConfiguration('A', 'A'), /Workspace changed/)
  await assert.rejects(s.selectDevice('ios', 'A'), /Workspace changed/)
  await s.selectConfiguration('B', 'B')
  await s.startRun()
  assert.equal(s.snapshot().session.device, 'Chrome')
  s.focus(workspaceId = 'A')
  assert.equal(s.snapshot().session, null)
  assert.equal(s.snapshot().device.id, 'ios')
  assert.equal((await s.launchConfigurations()).selected, 'A')
  const restarted = createApplication(orca, () => {})
  await restarted.init()
  assert.equal(restarted.snapshot().configuration, 'A')
  s.focus(workspaceId = 'B')
  assert.equal(s.snapshot().state, 'starting')
})

test('a stale workspace request never launches Flutter with another workspace package path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orca-workspace-race-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = { A: join(root, 'A'), B: join(root, 'B') }
  mkdirSync(paths.A, { recursive: true })
  mkdirSync(join(paths.B, 'web'), { recursive: true })
  writeFileSync(join(paths.A, 'pubspec.yaml'), 'name: app_a\ndependencies:\n  flutter:\n    sdk: flutter\n')
  writeFileSync(join(paths.B, 'web/pubspec.yaml'), 'name: web_pkg\ndependencies:\n  flutter:\n    sdk: flutter\n')
  const workspaces = Object.entries(paths).map(([id, path]) => ({ id, path }))
  let workspaceId = 'A'
  let pendingList: { started: () => void; gate: Promise<void> } | null = null
  const orca = {
    storage: { get: async () => null, set: async () => {} },
    settings: { get: async (key) => key === 'sdkMode' ? 'path' : undefined },
    host: {
      call: async (method) => {
        if (method === 'workspace.readContext') return { workspaceId }
        if (method === 'workspace.list') {
          const pending = pendingList
          if (pending) {
            pendingList = null
            pending.started()
            await pending.gate
          }
          return { workspaces }
        }
        if (method === 'terminal.create') return { terminalId: 'term' }
        return {}
      }
    }
  }
  const spawned: unknown[] = []
  const s = createApplication(orca, () => {}, {
    spawnFlutter: (file, argv, options) => {
      spawned.push({ file, argv, options })
      return Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    }
  })
  await s.init()
  assert.equal(s.snapshot().workspaceId, 'A')
  assert.equal(s.snapshot().packageName, '.')

  let started!: () => void
  let release!: () => void
  const startedPromise = new Promise<void>((resolve) => { started = resolve })
  const gate = new Promise<void>((resolve) => { release = resolve })
  pendingList = { started, gate }
  const request = s.startRun()
  await startedPromise

  workspaceId = 'B'
  s.focus('B')
  await s.context()
  assert.equal(s.snapshot().workspaceId, 'B')
  assert.equal(s.snapshot().packageName, 'web')

  release()
  await assert.rejects(request, /Workspace changed/)
  assert.equal(spawned.length, 0)
  assert.equal(s.snapshot().state, 'idle')
})
