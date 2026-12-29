import assert from 'node:assert/strict'
import test from 'node:test'
import { createDevToolsService } from './service.ts'
import { createDebugSession, createDevToolsFixture } from './devtools.test-support.ts'

test('context invalidation releases tooling and preview without another DevTools request', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  assert.deepEqual(fixture.stopOrder, ['preview-1', 'tooling-1'])
  service.dispose()
})

test('context invalidation leaves the previous workspace Run untouched', async () => {
  const fixture = createDevToolsFixture()
  const run = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: {} }
  fixture.setCurrentRun(run)
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))

  assert.strictEqual(fixture.ports.currentRun('one'), run)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  service.dispose()
})

test('session checks accept a recreated run object with the same identity and reject a new history', async () => {
  const fixture = createDevToolsFixture()
  const baseCurrentRun = fixture.ports.currentRun
  const run = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: { vmService: 'ws://127.0.0.1:1/ws' }, runId: 'run-1', historyId: 'run-1' }
  fixture.setCurrentRun(run)
  // Mirrors src/composition.ts: every read rebuilds the run object with the same ids.
  fixture.ports.currentRun = (id) => {
    const current = baseCurrentRun.call(fixture.ports, id)
    return current ? { ...current } : null
  }
  let gateTree = false
  let releaseTree: (() => void) | null = null
  fixture.ports.widgetTree = async () => {
    if (!gateTree) return { workspaceId: null, truncated: false, nodes: 0, root: null }
    await new Promise<void>((resolve) => { releaseTree = resolve })
    return { workspaceId: null, truncated: false, nodes: 0, root: null }
  }
  let gateExtension = false
  let releaseExtension: (() => void) | null = null
  const baseCallExtension = fixture.ports.vm.callExtension
  fixture.ports.vm.callExtension = async (uri, method, params) => {
    const result = await baseCallExtension(uri, method, params)
    if (gateExtension) await new Promise<void>((resolve) => { releaseExtension = resolve })
    return result
  }
  const service = createDevToolsService(fixture.ports)

  await service.widgetTree()
  await service.vm('dumpWidgets')

  gateTree = true
  const tree = service.widgetTree()
  while (!releaseTree) await new Promise((resolve) => setImmediate(resolve))
  fixture.setCurrentRun({ ...run, runId: 'run-2', historyId: 'run-2' })
  releaseTree!()
  await assert.rejects(tree, /Flutter session changed/)

  gateExtension = true
  const dump = service.vm('dumpWidgets')
  while (!releaseExtension) await new Promise((resolve) => setImmediate(resolve))
  fixture.setCurrentRun({ ...run, runId: 'run-3', historyId: 'run-3' })
  releaseExtension!()
  await assert.rejects(dump, /Flutter session changed/)
  service.dispose()
})

test('unchanged context keeps the existing tooling session', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  await service.ensureTooling()

  assert.equal(fixture.toolingStarts.length, 1)
  assert.equal(fixture.toolingStops.size, 0)
  service.dispose()
})

test('devtools service reuses tooling for the same workspace and stops stale tooling', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  await service.ensureTooling()
  assert.equal(fixture.toolingStarts.length, 1)

  fixture.setWorkspace(fixture.workspaces.two)
  await service.ensureTooling()
  assert.equal(fixture.toolingStarts.length, 2)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)

  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.toolingStops.get('tooling-2'), 1)
})

test('dispose cancels pending tooling and late completion is released without opening a tab', async () => {
  const fixture = createDevToolsFixture({ toolingStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const pending = service.openSidebar()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  service.dispose()
  fixture.resolveTooling(fixture.toolingStarts[0])

  await assert.rejects(pending, /disposed|cancelled|replaced/i)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.tabs.length, 0)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
})

test('dispose cancels pending preview and releases its late resource without waiting for timeout', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const pending = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))
  service.dispose()
  fixture.resolvePreview(fixture.previewStarts[0])

  await assert.rejects(pending, /disposed|changed|cancelled/i)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.previewStops.get('preview-1'), 1)
})

test('context invalidation rejects a pending tooling operation and permits a fresh request', async () => {
  const fixture = createDevToolsFixture({ toolingStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const stale = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  service.invalidateContext()
  fixture.resolveTooling(fixture.toolingStarts[0])
  await assert.rejects(stale, /context changed|disposed or tooling was replaced/i)

  const fresh = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[1])
  await fresh
  assert.equal(fixture.toolingStarts.length, 2)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  service.dispose()
})

test('devtools service coalesces concurrent tooling and restarts after connection closes', async () => {
  const fixture = createDevToolsFixture({ toolingStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const first = service.ensureTooling()
  const second = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[0])
  assert.strictEqual(await first, await second)
  assert.equal(fixture.toolingStarts.length, 1)

  fixture.setClientOpen('tooling-1', false)
  const replacement = service.ensureTooling()
  const concurrentReplacement = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[1])
  assert.strictEqual(await replacement, await concurrentReplacement)
  assert.equal(fixture.toolingStarts.length, 2)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  service.dispose()
  service.dispose()
})

test('startup and cleanup failures remain handled across repeated dispose', async () => {
  const fixture = createDevToolsFixture({ toolingStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)
  const pending = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.rejectTooling(new Error('startup failed'))
  await assert.rejects(pending, /startup failed/)
  service.dispose()
  service.dispose()

  const cleanupFixture = createDevToolsFixture()
  const cleanupService = createDevToolsService(cleanupFixture.ports)
  const tooling = await cleanupService.ensureTooling()
  tooling.stop = () => { throw new Error('cleanup failed') }
  cleanupService.dispose()
  cleanupService.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(cleanupFixture.toolingStops.size, 0)
})

test('closed tooling can fail once and recover on a later request', async () => {
  const fixture = createDevToolsFixture({ toolingStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const first = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[0])
  await first
  fixture.setClientOpen('tooling-1', false)

  const failed = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.rejectTooling(new Error('replacement failed'))
  await assert.rejects(failed, /replacement failed/)

  const recovered = service.ensureTooling()
  while (!fixture.toolingGate) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[2])
  await recovered
  assert.equal(fixture.toolingStarts.length, 3)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  service.dispose()
})

test('closed tooling replacement stops its linked preview before creating new tooling', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setClientOpen('tooling-1', false)
  await service.ensureTooling()

  assert.equal(fixture.toolingStarts.length, 2)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('devtools service synchronizes an already active run after tooling starts', async () => {
  const fixture = createDevToolsFixture()
  const session = createDebugSession()
  fixture.ports.currentDevice = () => 'phone'
  fixture.ports.debugSessions = () => [session]
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.syncCalls.length, 1)
  assert.equal(fixture.syncCalls[0].deviceId, 'phone')
  assert.deepEqual(fixture.syncCalls[0].sessions, [session])
  service.dispose()
})

test('devtools public actions share one tooling session', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await Promise.all([service.ensureTooling(), service.widgetPreview()])
  assert.equal(fixture.toolingStarts.length, 1)
  assert.equal(fixture.previewStarts.length, 1)
  assert.equal(fixture.previewToolingIds.get('preview-1'), 'tooling-1')
  service.dispose()
})

test('sidebar, DevTools page and preview share one ready tooling and preview', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  const sidebar = service.openSidebar()
  const page = service.openDevToolsPage({ page: 'inspector' })
  const preview = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolvePreview(fixture.previewStarts[0])
  await Promise.all([sidebar, page, preview])

  assert.equal(fixture.toolingStarts.length, 1)
  assert.equal(fixture.previewStarts.length, 1)
  assert.equal(fixture.previewStarts.filter((resource) => resource.running).length, 1)
  service.dispose()
})

test('returning A after B creates fresh tooling instead of reusing released infrastructure', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setWorkspace(fixture.workspaces.two)
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))
  await service.ensureTooling()
  fixture.setWorkspace(fixture.workspaces.one)
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))
  await service.ensureTooling()

  assert.equal(fixture.toolingStarts.length, 3)
  assert.equal(fixture.toolingStarts[0].id, 'tooling-1')
  assert.equal(fixture.toolingStarts[2].id, 'tooling-3')
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.toolingStops.get('tooling-2'), 1)
  service.dispose()
})

test('context invalidation releases package P1 infrastructure before switching to P2', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  fixture.setWorkspace(fixture.workspaces.packages[0])
  await service.widgetPreview()
  fixture.setWorkspace(fixture.workspaces.packages[1])
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(fixture.toolingStarts[0].workspaceId, 'package-one')
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('context invalidation releases active infrastructure when focus becomes null', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('context invalidation stops workspace A infrastructure before focus moves to B', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setWorkspace(fixture.workspaces.two)
  service.invalidateContext()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(fixture.toolingStarts.length, 1)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('devtools service coalesces preview and stops it when the workspace changes', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await Promise.all([service.widgetPreview(), service.widgetPreview()])
  assert.equal(fixture.previewStarts.length, 1)

  fixture.setWorkspace(fixture.workspaces.two)
  await service.widgetPreview()
  assert.equal(fixture.previewStarts.length, 2)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('devtools service reuses a preview request after tooling is already ready', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  const first = service.widgetPreview()
  const second = service.widgetPreview()
  const third = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.previewStarts.length, 1)

  fixture.resolvePreview(fixture.previewStarts[0])
  await Promise.all([first, second, third])
  assert.equal(fixture.previewStarts.length, 1)
  service.dispose()
})

test('preview startup failure clears the request and permits a retry', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const first = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))
  fixture.rejectPreview()
  await assert.rejects(first, /preview failed/)

  const second = service.widgetPreview()
  while (fixture.previewStarts.length < 2) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolvePreview(fixture.previewStarts[1])
  await second
  assert.equal(fixture.previewStarts.length, 2)
  service.dispose()
})

test('a completed preview is replaced on the next request', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setPreviewRunning('preview-1', false)
  await service.widgetPreview()

  assert.equal(fixture.previewStarts.length, 2)
  assert.equal(fixture.previewStops.get('preview-1') ?? 0, 0)
  assert.equal(fixture.previewStarts[1].running, true)
  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.previewStops.get('preview-2'), 1)
})

test('stale preview completion cannot replace a newer workspace preview', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const first = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))
  fixture.setWorkspace(fixture.workspaces.two)
  const second = service.widgetPreview()
  while (fixture.previewStarts.length < 2) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolvePreview(fixture.previewStarts[1])
  await second
  fixture.resolvePreview(fixture.previewStarts[0])
  await assert.rejects(first, /Workspace changed/)
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('failed tab opens release only an unused new preview', async () => {
  const fixture = createDevToolsFixture({ openTabError: new Error('tab failed') })
  const service = createDevToolsService(fixture.ports)

  const results = await Promise.allSettled([service.widgetPreview(), service.widgetPreview()])
  assert.equal(results.filter((result) => result.status === 'rejected').length, 2)
  assert.equal(fixture.previewStarts.length, 1)
  assert.equal(fixture.previewStops.get('preview-1'), 1)

  fixture.setOpenTabError()
  await service.widgetPreview()
  assert.equal(fixture.previewStarts.length, 2)
  service.dispose()
})

test('a tab error does not stop an already opened preview', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setOpenTabError(new Error('tab failed'))
  await assert.rejects(service.widgetPreview(), /tab failed/)
  assert.equal(fixture.previewStops.get('preview-1') ?? 0, 0)
  fixture.setOpenTabError()
  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.previewStops.get('preview-1'), 1)
})

test('dispose is idempotent for every preview instance', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  service.dispose()
  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.previewStops.get('preview-1'), 1)
})

test('preview is bound to the tooling instance that created it', async () => {
  const fixture = createDevToolsFixture({ previewStart: 'controlled' })
  const service = createDevToolsService(fixture.ports)

  const firstPreview = service.widgetPreview()
  while (fixture.previewStarts.length < 1) await new Promise((resolve) => setImmediate(resolve))

  fixture.setClientOpen('tooling-1', false)
  const replacement = service.ensureTooling()
  while (fixture.toolingStarts.length < 2) await new Promise((resolve) => setImmediate(resolve))
  fixture.resolveTooling(fixture.toolingStarts[1])
  await replacement

  fixture.resolvePreview(fixture.previewStarts[0])
  await assert.rejects(firstPreview, /Workspace changed/)
  assert.equal(fixture.previewToolingIds.get('preview-1'), 'tooling-1')
  assert.equal(fixture.previewStops.get('preview-1'), 1)
  service.dispose()
})

test('replacement tooling receives a new preview base URL', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await service.widgetPreview()
  fixture.setClientOpen('tooling-1', false)
  await service.ensureTooling()
  await service.widgetPreview()

  assert.equal(fixture.previewStarts.length, 2)
  assert.equal(fixture.previewToolingIds.get('preview-2'), 'tooling-2')
  assert.equal(fixture.tabs.at(-1)?.url, fixture.previewStarts[1].url)
  service.dispose()
})

test('opening pages replaces a closed tooling session before opening a tab', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)
  await service.ensureTooling()
  fixture.setClientOpen('tooling-1', false)

  await service.openSidebar()
  assert.equal(fixture.toolingStarts.length, 2)
  assert.equal(fixture.toolingStops.get('tooling-1'), 1)
  assert.equal(fixture.tabs.at(-1)?.url, 'http://127.0.0.1:2/editorSidebar')
  service.dispose()
})

test('opening pages rejects a missing URL without opening a tab', async () => {
  const fixture = createDevToolsFixture({ pageUrlResult: null })
  const service = createDevToolsService(fixture.ports)

  await assert.rejects(service.openDevToolsPage({ page: 'inspector' }), /DevTools page is unavailable/)
  assert.equal(fixture.tabs.length, 0)
  service.dispose()
})

test('copy VM URI uses the original HTTP Run link, not the WebSocket debug session URI', async () => {
  const fixture = createDevToolsFixture()
  fixture.setCurrentRun({
    root: '/tmp/devtools-one', mode: 'debug', state: 'running', deviceId: 'phone',
    links: { vmService: 'http://127.0.0.1:50374/token=/' }
  })
  fixture.ports.debugSessions = () => [{
    id: 'app', name: 'Flutter', vmServiceUri: 'ws://127.0.0.1:50374/token=/ws',
    vmServiceUriSource: 'http://127.0.0.1:50374/token=/', flutterMode: 'debug', flutterDeviceId: 'phone',
    debuggerType: 'Flutter', projectRootPath: '/tmp/devtools-one'
  }]
  const service = createDevToolsService(fixture.ports)

  assert.equal(await service.copyUri('vm'), 'URI copied')
  assert.deepEqual(fixture.copiedUris, ['http://127.0.0.1:50374/token=/'])
  service.dispose()
})

test('copy DTD URI uses the active tooling and does not use the VM URI', async () => {
  const fixture = createDevToolsFixture()
  fixture.setCurrentRun({
    root: '/tmp/devtools-one', mode: 'debug', state: 'running', deviceId: 'phone',
    links: { vmService: 'http://127.0.0.1:50374/token=/' }
  })
  const service = createDevToolsService(fixture.ports)

  assert.equal(await service.copyUri('dtd'), 'URI copied')
  assert.deepEqual(fixture.copiedUris, ['ws://127.0.0.1:1/dtd'])
  service.dispose()
})

test('copy URI preserves missing Run and DTD errors without substituting another URI', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)

  await assert.rejects(service.copyUri('vm'), /No VM service/)
  fixture.ports.startTooling = async () => ({
    workspaceId: 'one', root: '/tmp/devtools-one', workspaceRoot: '/tmp/devtools-one', baseUrl: 'http://127.0.0.1:1/', dtdUri: '',
    client: { open: true, postEvent: () => {} }, stop: () => {}, sync: async () => {}
  })
  await assert.rejects(service.copyUri('dtd'), /No DTD/)
  assert.deepEqual(fixture.copiedUris, [])
  service.dispose()
})

test('dumpWidgets logs real LF and CRLF lines without changing order or indentation', async () => {
  const fixture = createDevToolsFixture({ vmExtensionData: 'Widget\n  Child\r\n\r\n  Grandchild\\n' })
  const lines: string[] = []
  const run = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: { vmService: 'http://127.0.0.1:1/' }, log: (line: string) => lines.push(line) }
  fixture.setCurrentRun(run)
  const service = createDevToolsService(fixture.ports)

  assert.equal(await service.vm('dumpWidgets'), 'See Run output')
  assert.deepEqual(fixture.vmCalls, [{ uri: 'http://127.0.0.1:1/', method: 'ext.flutter.debugDumpApp', params: {} }])
  assert.deepEqual(lines, ['Widget', '  Child', '', '  Grandchild\\n'])
  service.dispose()
})

test('dumpRenderTree logs the render tree through the correct VM extension', async () => {
  const fixture = createDevToolsFixture({ vmExtensionData: 'Render\r\n  RenderObject' })
  const lines: string[] = []
  fixture.setCurrentRun({ root: '/tmp/devtools-one', mode: 'debug', state: 'running', deviceId: 'phone', links: { vmService: 'http://127.0.0.1:2/' }, log: (line: string) => lines.push(line) })
  const service = createDevToolsService(fixture.ports)

  assert.equal(await service.vm('dumpRenderTree'), 'See Run output')
  assert.equal(fixture.vmCalls[0].method, 'ext.flutter.debugDumpRenderTree')
  assert.deepEqual(lines, ['Render', '  RenderObject'])
  service.dispose()
})

test('each tooling generation starts DTD synchronization from a clean state', async () => {
  const fixture = createDevToolsFixture()
  const session = createDebugSession()
  fixture.ports.debugSessions = () => [session]
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.syncCalls.length, 1)
  assert.equal(fixture.syncCalls[0].previous, undefined)

  fixture.setClientOpen('tooling-1', false)
  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fixture.syncCalls.length, 2)
  assert.equal(fixture.syncCalls[1].toolingId, 'tooling-2')
  assert.equal(fixture.syncCalls[1].previous, undefined)
  service.dispose()
})

test('unchanged debug session is not synchronized again for a log-only refresh', async () => {
  const fixture = createDevToolsFixture()
  const session = createDebugSession()
  fixture.ports.debugSessions = () => [session]
  const service = createDevToolsService(fixture.ports)

  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  await service.syncTooling()
  await service.syncTooling()

  assert.equal(fixture.syncCalls.length, 1)
  service.dispose()
})

test('a pending VM sync preserves Stop and the following Run in order', async () => {
  const fixture = createDevToolsFixture()
  const service = createDevToolsService(fixture.ports)
  const tooling = await service.ensureTooling()
  await service.syncTooling()
  let release!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const transitions: string[] = []
  tooling.sync = async (_, sessions, previous) => {
    transitions.push(`${previous?.id ?? '-'} -> ${sessions[0]?.id ?? '-'}`)
    await blocked
  }
  fixture.ports.debugSessions = () => [createDebugSession()]
  const first = service.syncTooling()
  await new Promise((resolve) => setImmediate(resolve))
  fixture.ports.debugSessions = () => []
  const stop = service.syncTooling()
  fixture.ports.debugSessions = () => [createDebugSession({ id: 'next' })]
  const next = service.syncTooling()
  assert.deepEqual(transitions, ['- -> app'])
  release()
  await Promise.all([first, stop, next])
  assert.deepEqual(transitions, ['- -> app', 'app -> -', '- -> next'])
  service.dispose()
})

test('a stale synchronization cannot update state after tooling replacement', async () => {
  const fixture = createDevToolsFixture()
  const session = createDebugSession()
  fixture.ports.debugSessions = () => [session]
  const service = createDevToolsService(fixture.ports)
  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))

  let release!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const first = fixture.toolingStarts[0]
  first.sync = async (_device, _sessions, _previous, isCurrent) => {
    await blocked
    if (isCurrent?.()) fixture.syncCalls.push({ toolingId: first.id, deviceId: 'stale', sessions: [] })
  }
  fixture.ports.debugSessions = () => [{ ...session, name: 'changed' }]
  const stale = service.syncTooling()
  fixture.setClientOpen('tooling-1', false)
  await service.ensureTooling()
  release()
  await stale

  assert.equal(fixture.syncCalls.some((call) => call.deviceId === 'stale'), false)
  service.dispose()
})

test('DTD synchronization failure is retried by the next current notification', async () => {
  const fixture = createDevToolsFixture()
  const session = createDebugSession()
  fixture.ports.debugSessions = () => [session]
  const service = createDevToolsService(fixture.ports)
  await service.ensureTooling()
  await new Promise((resolve) => setImmediate(resolve))
  const tooling = fixture.toolingStarts[0]
  let attempts = 0
  tooling.sync = async (deviceId, sessions) => {
    attempts++
    if (attempts === 1) throw new Error('DTD unavailable')
    fixture.syncCalls.push({ toolingId: tooling.id, deviceId, sessions })
  }
  fixture.ports.currentDevice = () => 'phone'
  await service.syncTooling()
  await service.syncTooling()

  assert.equal(attempts, 2)
  assert.equal(fixture.syncCalls.length, 2)
  service.dispose()
})

test('dump output rejects VM errors and does not log after the Run is replaced', async () => {
  const fixture = createDevToolsFixture({ vmExtensionData: 'old output' })
  const lines: string[] = []
  const first = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: { vmService: 'http://127.0.0.1:3/' }, log: (line: string) => lines.push(line) }
  fixture.setCurrentRun(first)
  const service = createDevToolsService(fixture.ports)
  fixture.ports.vm.callExtension = async () => {
    fixture.setCurrentRun({ ...first, links: { vmService: 'http://127.0.0.1:4/' } })
    return { data: 'stale' }
  }
  await assert.rejects(service.vm('dumpWidgets'), /Flutter session changed/)
  assert.deepEqual(lines, [])

  fixture.ports.vm.callExtension = async () => { throw new Error('VM extension failed') }
  await assert.rejects(service.vm('dumpRenderTree'), /VM extension failed/)
  service.dispose()
})

test('adapter errors travel through DevToolsService into the published widget picker snapshot', async () => {
  const fixture = createDevToolsFixture()
  const run = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: { vmService: 'ws://127.0.0.1:1/ws' }, runId: 'run-1', historyId: 'run-1' }
  fixture.setCurrentRun(run)
  let reportError: ((error: Error) => void) | null = null
  let adapterStarts = 0
  fixture.ports.widgetPicker = (onSelected, onError) => {
    // The service factory must forward both callbacks: onError is how VM client failures
    // (remote close, socket errors) reach the panel snapshot.
    reportError = onError ?? null
    void onSelected
    return { start: async () => { adapterStarts++ }, cancel: async () => {} }
  }
  const service = createDevToolsService(fixture.ports)
  const snapshot = await service.startWidgetPicker()
  assert.equal(snapshot.status, 'waiting')
  assert.equal(adapterStarts, 1)
  assert.ok(reportError, 'the widget picker port must receive onError')
  reportError!(new Error('VM service connection closed. Try selecting again.'))
  const failed = service.widgetPicker.snapshot()
  assert.equal(failed.status, 'error')
  assert.equal(failed.error, 'VM service connection closed. Try selecting again.')
  assert.equal(failed.context?.runId, 'run-1')
  service.dispose()
})

test('widget picker snapshots are published to the panel channel while selections and errors arrive', async () => {
  const fixture = createDevToolsFixture()
  const run = { root: '/tmp/devtools-one', mode: 'debug', state: 'running' as const, deviceId: 'phone', links: { vmService: 'ws://127.0.0.1:1/ws' }, runId: 'run-1', historyId: 'run-1' }
  fixture.setCurrentRun(run)
  const published: Array<{ status?: string; context?: { workspaceId?: string; packageName?: string | null; runId?: string }; widget?: { name?: string; source?: unknown; parents?: Array<{ source?: unknown }> }; error?: string | null }> = []
  fixture.ports.onWidgetPickerChange = (snapshot) => published.push(snapshot)
  let deliver: ((widget: import('../../contracts/devtools.ts').SelectedWidget) => void) | null = null
  let fail: ((error: Error) => void) | null = null
  fixture.ports.widgetPicker = (onSelected, onError) => {
    deliver = onSelected
    fail = onError ?? null
    void onSelected
    return { start: async () => {}, cancel: async () => {} }
  }
  const service = createDevToolsService(fixture.ports)
  await service.startWidgetPicker()
  assert.equal(published.at(-1)?.status, 'waiting')
  assert.deepEqual(published.at(-1)?.context, { workspaceId: 'one', packageName: null, runId: 'run-1' })
  deliver!({ name: 'ElevatedButton', source: { file: '/tmp/devtools-one/lib/main.dart', line: 42, column: 12 }, parents: [{ name: 'Column', source: { file: '/outside/lib/other.dart', line: 3, column: 1 } }] })
  const card = published.at(-1)
  assert.equal(card?.status, 'selected')
  assert.equal(card?.widget?.name, 'ElevatedButton')
  assert.deepEqual(card?.widget?.source, { file: 'lib/main.dart', line: 42, column: 12 })
  assert.equal(card?.widget?.parents[0]?.source, null, 'sources outside the workspace are never exposed')
  fail!(new Error('VM service connection closed. Try selecting again.'))
  assert.equal(published.at(-1)?.status, 'error')
  assert.equal(published.at(-1)?.error, 'VM service connection closed. Try selecting again.')
  assert.equal(published.at(-1)?.context?.runId, 'run-1')
  service.dispose()
})
