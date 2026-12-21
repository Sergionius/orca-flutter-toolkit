import assert from 'node:assert/strict'
import test from 'node:test'
import { createDevToolsService } from './service.ts'

test('devtools service reuses tooling for the same workspace and stops stale tooling', async () => {
  let starts = 0
  let stops = 0
  const tooling = (id: string) => ({ workspaceId: id, root: `/tmp/${id}`, workspaceRoot: `/tmp/${id}`, baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', client: { open: true, postEvent: () => {} }, stop: () => { stops++ }, sync: async () => {} })
  let current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const service = createDevToolsService({
    workspace: async () => current,
    currentDevice: () => null,
    debugSessions: () => [],
    startTooling: async (ws) => { starts++; return tooling(ws.id) },
    openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: current.id, truncated: false, nodes: 0, root: null }),
    preview: async () => { throw new Error('not used') }, screenshot: async () => '', copyUri: async () => {}
  })
  await service.ensureTooling(); await service.ensureTooling()
  assert.equal(starts, 1)
  current = { ...current, id: 'two', path: '/tmp/two', workspaceRoot: '/tmp/two' }
  await service.ensureTooling()
  assert.equal(starts, 2)
  assert.equal(stops, 1)
  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(stops, 2)
})

test('devtools service coalesces concurrent tooling and restarts after connection closes', async () => {
  let starts = 0
  let resolveStart: ((value: ReturnType<typeof makeTooling>) => void) | undefined
  const makeTooling = () => ({ workspaceId: 'one', root: '/tmp/one', workspaceRoot: '/tmp/one', baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', client: { open: true, postEvent: () => {} }, stop: () => {}, sync: async () => {} })
  const current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const service = createDevToolsService({
    workspace: async () => current, currentDevice: () => null, debugSessions: () => [],
    startTooling: async () => {
      starts++
      if (starts > 1) return makeTooling()
      return await new Promise((resolve) => { resolveStart = resolve })
    },
    openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: 'one', truncated: false, nodes: 0, root: null }),
    preview: async () => { throw new Error('not used') }, screenshot: async () => '', copyUri: async () => {}
  })
  const first = service.ensureTooling()
  const second = service.ensureTooling()
  while (!resolveStart) await new Promise((resolve) => setImmediate(resolve))
  resolveStart(makeTooling())
  assert.strictEqual(await first, await second)
  assert.equal(starts, 1)
  const client = (await first).client as { open: boolean }
  client.open = false
  await service.ensureTooling()
  assert.equal(starts, 2)
  service.dispose()
  service.dispose()
})

test('devtools service synchronizes an already active run after tooling starts', async () => {
  const calls: unknown[] = []
  const current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const session = { id: 'app', name: 'Flutter', vmServiceUri: 'ws://127.0.0.1:1/ws', vmServiceUriSource: 'http://127.0.0.1:1/', flutterMode: 'debug', flutterDeviceId: 'phone', debuggerType: 'Flutter' as const, projectRootPath: '/tmp/one' }
  const tooling = { workspaceId: 'one', root: '/tmp/one', workspaceRoot: '/tmp/one', baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', client: { open: true, postEvent: () => {} }, stop: () => {}, sync: async (...args: unknown[]) => { calls.push(args) } }
  const service = createDevToolsService({
    workspace: async () => current, currentDevice: () => 'phone', debugSessions: () => [session],
    startTooling: async () => tooling,
    openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: 'one', truncated: false, nodes: 0, root: null }),
    preview: async () => { throw new Error('not used') }, screenshot: async () => '', copyUri: async () => {}
  })
  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.length, 1)
  assert.equal((calls[0] as unknown[])[0], 'phone')
  assert.deepEqual((calls[0] as unknown[])[1], [session])
  service.dispose()
})

test('devtools public actions share one tooling session', async () => {
  let toolingStarts = 0
  let previewStarts = 0
  const current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const tooling = { workspaceId: 'one', root: '/tmp/one', workspaceRoot: '/tmp/one', baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', client: { open: true, postEvent: () => {} }, stop: () => {}, sync: async () => {} }
  const service = createDevToolsService({
    workspace: async () => current, currentDevice: () => null, debugSessions: () => [],
    startTooling: async () => { toolingStarts++; return tooling },
    openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: 'one', truncated: false, nodes: 0, root: null }),
    preview: async () => { previewStarts++; return { url: 'http://preview', root: current.path, running: true, stop: () => {} } },
    screenshot: async () => '', copyUri: async () => {}
  })

  await Promise.all([service.ensureTooling(), service.widgetPreview()])
  assert.equal(toolingStarts, 1)
  assert.equal(previewStarts, 1)
  service.dispose()
})

test('devtools service coalesces preview and stops it when the workspace changes', async () => {
  let starts = 0
  let stopped = 0
  let running = true
  const current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const tooling = { workspaceId: 'one', root: '/tmp/one', workspaceRoot: '/tmp/one', baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', client: { open: true, postEvent: () => {} }, stop: () => {}, sync: async () => {} }
  const service = createDevToolsService({
    workspace: async () => current, currentDevice: () => null, debugSessions: () => [],
    startTooling: async (ws) => ({ ...tooling, workspaceId: ws.id, root: ws.root }),
    openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: current.id, truncated: false, nodes: 0, root: null }),
    preview: async () => { starts++; return { url: 'http://preview', root: current.path, get running() { return running }, stop: () => { stopped++; running = false } } },
    screenshot: async () => '', copyUri: async () => {}
  })
  await Promise.all([service.widgetPreview(), service.widgetPreview()])
  assert.equal(starts, 1)
  current.id = 'two'; current.path = '/tmp/two'; current.workspaceRoot = '/tmp/two'
  await service.widgetPreview()
  assert.equal(starts, 2)
  assert.equal(stopped, 1)
  service.dispose()
})
