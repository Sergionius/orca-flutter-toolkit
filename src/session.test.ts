import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { createApplication } from './composition.ts'
import { createDevToolsTestSupport } from './devtools.test-support.ts'
import { FlutterMachine } from './adapters/flutter/machine.ts'
import { createVmClient } from './adapters/devtools/vm.ts'
import { DISPOSE_GROUP, INSPECTOR_SHOW, PARENT_CHAIN, SELECTED_SUMMARY, SELECTED_WIDGET } from './adapters/devtools/widget-picker.ts'
import { formatWidgetFeedbackMarkdown } from './domain/devtools/widget-feedback.ts'
import { installTestSdk } from './test-sdk-fixture.ts'

installTestSdk()

function child() {
  const proc = Object.assign(new EventEmitter(), { pid: undefined as number | undefined, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), sent: [], events: [] })
  proc.stdin.on('data', (data) => proc.sent.push(JSON.parse(data)[0]))
  proc.event = (event, params = {}) => { proc.events.push({ event, params }); proc.stdout.write(`${JSON.stringify([{ event, params }])}\n`) }
  proc.reply = (result, id = proc.sent.at(-1).id) => proc.stdout.write(`${JSON.stringify([{ id, result }])}\n`)
  proc.ready = (appId, mode = 'debug') => {
    proc.event('app.start', { appId, mode, deviceId: appId })
    proc.event('app.started', { appId })
  }
  proc.close = (code = 0) => proc.emit('close', code)
  return proc
}

async function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sessions-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  writeFileSync(join(root, 'pubspec.yaml'), 'dependencies:\n  flutter:\n    sdk: flutter\n')
  const children = []
  let workspaceId = 'A'
  const session = createApplication({
    storage: options.storage ?? { get: async () => null, set: async () => {} }, settings: { get: async (key) => key === 'sdkMode' ? 'flutter' : undefined },
    host: { call: async (method, input) => {
      if (method === 'workspace.readContext') return { workspaceId }
      if (method === 'workspace.list') return { workspaces: ['A', 'B'].map((id) => ({ id, path: root })) }
      if (options.hostCall) return options.hostCall(method, input)
      throw new Error(`Unexpected host method: ${method}`)
    } }
  }, () => {}, {
    spawnFlutter: (file, argv) => {
      if (!options.buildSpawn) {
        assert.equal(file, 'flutter')
        assert.ok(argv.includes('--machine'))
      }
      const proc = child()
      children.push(proc)
      return proc
    },
    deviceCommands: options.deviceCommands,
    widgetConnect: options.widgetConnect ?? null,
    devtools: options.devtools,
    onWidgetPickerChange: options.onWidgetPickerChange
  })
  await session.init()
  t.after(() => children.forEach((c) => c.close()))
  return { session, children, root, focus(id) { workspaceId = id; session.focus(id) } }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms))

// A scripted Dart VM Service connection: JSON-RPC requests are answered by a Flutter-shaped brain,
// and notifications carry the real `params.event` envelopes. Driving the real `createVmClient`
// through the session composition exercises the actual wire decoding, not adapter callbacks.
class FakeVmSocket {
  static instances: FakeVmSocket[] = []
  static brain: ((frame: { id: number; method: string; params: Record<string, unknown> }) => unknown) | null = null
  static OPEN = 1
  static reset() { FakeVmSocket.instances = []; FakeVmSocket.brain = null }
  readyState = 0
  sent: string[] = []
  private handlers = new Map<string, Set<(event?: unknown) => void>>()
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeVmSocket.instances.push(this)
    // A real WebSocket starts connecting on construction; the fake opens itself the same way.
    queueMicrotask(() => { if (this.readyState === 0) this.open() })
  }
  addEventListener(kind: string, handler: (event?: unknown) => void) {
    const handlers = this.handlers.get(kind) ?? new Set()
    handlers.add(handler)
    this.handlers.set(kind, handlers)
  }
  send(value: string) {
    this.sent.push(value)
    const frame = JSON.parse(value) as { id?: number; method: string; params?: Record<string, unknown> }
    if (typeof frame.id !== 'number' || !FakeVmSocket.brain) return
    const result = FakeVmSocket.brain({ id: frame.id, method: frame.method, params: frame.params ?? {} })
    if (result !== undefined) this.message({ jsonrpc: '2.0', id: frame.id, result })
  }
  close() { this.readyState = 3; this.emit('close') }
  // A remote disconnect: the picker never closed the connection itself.
  drop() { this.readyState = 3; this.emit('close') }
  emit(kind: string, event: unknown = {}) { for (const handler of this.handlers.get(kind) ?? []) handler(event) }
  open() { this.readyState = FakeVmSocket.OPEN; this.emit('open') }
  message(value: unknown) { this.emit('message', { data: JSON.stringify(value) }) }
  notify(streamId: string, event: Record<string, unknown>) { this.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId, event } }) }
  requests(method: string) {
    return this.sent.map((raw) => JSON.parse(raw) as { method: string; params?: Record<string, unknown> }).filter((frame) => frame.method === method)
  }
}

// The Flutter Inspector answers in the shapes recorded against Flutter SDK 3.50.1: the selected
// nodes carry the widget object `valueId`, and _getParentChain returns diagnostic path steps that
// wrap the node in `node` while keeping the step's own subwidgets (the selection's siblings) in
// `children`.
function flutterInspectorBrain(root: string) {
  const fileUri = pathToFileURL(join(root, 'lib/main.dart')).href
  const buttonLocation = { file: fileUri, line: 42, column: 12, name: 'ElevatedButton' }
  const columnLocation = { file: fileUri, line: 30, column: 7, name: 'Column' }
  const extensions = [INSPECTOR_SHOW, SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN, 'ext.flutter.inspector.isWidgetTreeReady']
  const parentChain = [
    { node: { type: '_DiagnosticsNode', description: 'LoginScreen', valueId: 'root' }, children: [], childIndex: 0 },
    { node: { type: '_DiagnosticsNode', description: 'Column', valueId: 'column', creationLocation: columnLocation }, children: [
      { type: '_DiagnosticsNode', description: 'Text', valueId: 'sibling' },
      { type: '_DiagnosticsNode', description: 'ElevatedButton', valueId: 'button' }
    ], childIndex: 1 },
    { node: { type: '_DiagnosticsNode', description: 'ElevatedButton', valueId: 'button' }, children: [], childIndex: -1 }
  ]
  const state = {
    isolate: 'isolates/1',
    selectionOn: false,
    chainArgs: [] as string[],
    disposed: [] as string[],
    deferred: [] as Array<{ socket: FakeVmSocket; id: number }>,
    deferNextSummary: 0
  }
  const respond = (frame: { id: number; method: string; params: Record<string, unknown> }): unknown => {
    const { method, params } = frame
    if (method === 'getVM') return { type: 'VM', isolates: [{ id: state.isolate }] }
    if (method === 'getIsolate') return { type: 'Isolate', id: params.isolateId, extensionRPCs: extensions }
    if (method === 'streamListen' || method === 'streamCancel') return {}
    if (method === INSPECTOR_SHOW) {
      if (params.enabled === undefined) return { enabled: state.selectionOn }
      state.selectionOn = params.enabled === true || params.enabled === 'true'
      return { enabled: state.selectionOn }
    }
    if (method === SELECTED_SUMMARY) {
      if (state.deferNextSummary > 0) {
        state.deferNextSummary--
        state.deferred.push({ socket: FakeVmSocket.instances.at(-1)!, id: frame.id })
        return undefined
      }
      return { result: { type: '_DiagnosticsNode', description: 'ElevatedButton', valueId: 'button' } }
    }
    if (method === SELECTED_WIDGET) return { result: { type: '_DiagnosticsNode', description: 'ElevatedButton', valueId: 'button', creationLocation: buttonLocation } }
    if (method === PARENT_CHAIN) {
      state.chainArgs.push(String(params.arg))
      return { result: parentChain }
    }
    if (method === DISPOSE_GROUP) { state.disposed.push(String(params.objectGroup)); return {} }
    return {}
  }
  // One tap of the user: the navigate coordinates and the Debug/Inspect event of the same touch.
  const tap = (socket: FakeVmSocket, isolate = state.isolate) => {
    socket.notify('ToolEvent', { type: 'Event', kind: 'Extension', extensionKind: 'navigate', extensionData: { source: 'flutter.inspector', fileUri, line: 42, column: 12 }, isolate: { id: isolate } })
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 1735512000000, inspectObject: 'button', isolate: { id: isolate } })
  }
  return { state, respond, tap, fileUri }
}

async function pickerSession(t: { after: (callback: () => void) => unknown }, published: unknown[] = []) {
  FakeVmSocket.reset()
  const originalWebSocket = globalThis.WebSocket
  globalThis.WebSocket = FakeVmSocket as unknown as typeof WebSocket
  t.after(() => { globalThis.WebSocket = originalWebSocket })
  const { session, children, root } = await fixture(t, {
    widgetConnect: (uri: string) => createVmClient(uri),
    onWidgetPickerChange: (snapshot: unknown) => published.push(snapshot)
  })
  const brain = flutterInspectorBrain(root)
  FakeVmSocket.brain = brain.respond
  await session.startRun()
  children[0].ready('app-A')
  children[0].event('app.debugPort', { appId: 'app-A', wsUri: 'http://127.0.0.1:8123/token=abc/' })
  await flush()
  const runId = session.snapshot().logHistory?.historyId
  assert.ok(runId)
  const request = { workspaceId: 'A', packageName: '.', runId }
  return { session, children, brain, request, runId }
}

test('public VM dump actions reject when no Run is active', async (t) => {
  const { session } = await fixture(t)
  await assert.rejects(session.vm('dumpWidgets'), /Nothing is running/)
  await assert.rejects(session.vm('dumpRenderTree'), /Nothing is running/)
})

test('widget picker commands reject stale or absent run context', async (t) => {
  const { session, focus } = await fixture(t)
  const request = { workspaceId: 'A', packageName: '.', runId: 'missing-run' }
  await assert.rejects(session.startWidgetPicker(request), /Flutter session changed/)
  await assert.rejects(session.cancelWidgetPicker(request), /Flutter session changed/)
  assert.throws(() => session.widgetPickerState(request), /Flutter session changed/)
  focus('B'); await flush()
  await assert.rejects(session.startWidgetPicker({ ...request, workspaceId: 'A' }), /Flutter session changed/)
})

test('widget picker starts against a recreated run object from the real composition and waits for a tap', async (t) => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const extensions = ['ext.flutter.inspector.show', 'ext.flutter.inspector.getSelectedSummaryWidget', 'ext.flutter.inspector.getSelectedWidget']
  const client = {
    call: (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'getVM') return Promise.resolve({ isolates: [{ id: 'isolates/1' }] })
      if (method === 'getIsolate') return Promise.resolve({ extensionRPCs: extensions })
      if (method === 'ext.flutter.inspector.show') return Promise.resolve({ data: { enabled: true } })
      return Promise.resolve({})
    },
    listen: async () => () => {},
    onClose: () => () => {},
    close: () => {}
  }
  const { session, children } = await fixture(t, { widgetConnect: async () => client })
  await session.startRun()
  children[0].ready('app-A')
  children[0].event('app.debugPort', { appId: 'app-A', wsUri: 'ws://127.0.0.1:1234/private/ws' })
  await flush()
  const runId = session.snapshot().logHistory?.historyId
  assert.ok(runId)
  // The real composition rebuilds the run object on every currentRun call; the picker
  // must still reach waiting instead of reporting a false session change.
  const snapshot = await session.startWidgetPicker({ workspaceId: 'A', packageName: '.', runId })
  assert.equal(snapshot.status, 'waiting')
  assert.deepEqual(snapshot.context, { workspaceId: 'A', packageName: '.', runId })
  assert.equal(session.widgetPickerState({ workspaceId: 'A', packageName: '.', runId }).status, 'waiting')
  await session.cancelWidgetPicker({ workspaceId: 'A', packageName: '.', runId })
  assert.equal(session.widgetPickerState({ workspaceId: 'A', packageName: '.', runId }).status, 'idle')
  assert.ok(calls.some(({ method }) => method === 'ext.flutter.inspector.show'))
})

test('a real Flutter tap completes end to end through the session composition and exports clean markdown', async (t) => {
  const published: any[] = []
  const { session, brain, request } = await pickerSession(t, published)
  const waiting = await session.startWidgetPicker(request)
  assert.equal(waiting.status, 'waiting')
  assert.equal(session.widgetPickerState(request).status, 'waiting')

  const socket = FakeVmSocket.instances[0]
  assert.equal(socket.url, 'ws://127.0.0.1:8123/token=abc/ws')
  // The mode start follows the real protocol: streams are registered before selection is enabled.
  assert.deepEqual(socket.requests('streamListen').map((frame) => frame.params?.streamId), ['Debug', 'ToolEvent', 'Isolate'])
  for (const raw of socket.sent) assert.equal((JSON.parse(raw) as { jsonrpc?: string }).jsonrpc, '2.0')
  assert.equal(brain.state.selectionOn, true)

  brain.tap(socket)
  await settle()
  const card = session.widgetPickerState(request)
  assert.equal(card.status, 'selected')
  assert.deepEqual(card.context, { workspaceId: 'A', packageName: '.', runId: request.runId })
  assert.equal(card.widget?.name, 'ElevatedButton')
  assert.deepEqual(card.widget?.source, { file: 'lib/main.dart', line: 42, column: 12 })
  assert.deepEqual(card.widget?.parents, [
    { name: 'Column', source: { file: 'lib/main.dart', line: 30, column: 7 } },
    { name: 'LoginScreen', source: null }
  ])
  const serialized = JSON.stringify(card)
  assert.equal(serialized.includes('sibling'), false, 'the sibling of the parent step is not a candidate')
  assert.equal(serialized.includes('valueId'), false)
  assert.equal(serialized.includes('objectId'), false)
  assert.equal(serialized.includes('childIndex'), false)

  // The published snapshots carry the same card the panel will render.
  assert.ok(published.some((snapshot) => snapshot.status === 'waiting'))
  assert.equal(published.at(-1)?.status, 'selected')
  assert.equal(published.at(-1)?.widget?.name, 'ElevatedButton')

  // Wire-level arguments: no previousSelectionId, the selected object's valueId for the chain.
  const summaryFrame = socket.requests(SELECTED_SUMMARY).at(-1)
  const widgetFrame = socket.requests(SELECTED_WIDGET).at(-1)
  const chainFrame = socket.requests(PARENT_CHAIN).at(-1)
  assert.deepEqual(summaryFrame?.params, { isolateId: 'isolates/1', objectGroup: summaryFrame?.params?.objectGroup })
  assert.equal('arg' in (widgetFrame?.params ?? {}), false)
  assert.equal(chainFrame?.params?.arg, 'button')
  const readGroups = [summaryFrame, widgetFrame, chainFrame].map((frame) => frame?.params?.objectGroup)
  assert.equal(new Set(readGroups).size, 3)
  assert.deepEqual([...brain.state.disposed].sort(), [...readGroups].sort())
  assert.ok(socket.requests(INSPECTOR_SHOW).some((frame) => frame.params?.enabled === false))
  // A successful selection ends the mode: the connection is closed and streams unsubscribed.
  assert.equal(socket.readyState, 3)
  assert.equal(socket.requests('streamCancel').length, 3)

  // The annotation the panel prepares for the selected widget and for a parent candidate carries
  // exactly one element's data, and the exported markdown keeps the root-to-selection path clean.
  const markdown = formatWidgetFeedbackMarkdown([
    { intent: 'change', widgetName: card.widget!.name, source: card.widget!.source, widgetPath: ['LoginScreen', 'Column', 'ElevatedButton'], comment: 'The label is clipped' },
    { intent: 'question', widgetName: 'Column', source: card.widget!.parents[0].source, widgetPath: ['LoginScreen', 'Column'], comment: 'Why is this column full width?' }
  ])
  assert.ok(markdown.includes('### 1. ElevatedButton'))
  assert.ok(markdown.includes('- File: lib/main.dart:42:12'))
  assert.ok(markdown.includes('- Widget path: LoginScreen > Column > ElevatedButton'))
  assert.ok(markdown.includes('### 2. Column'))
  assert.equal(markdown.includes('sibling'), false)
  assert.equal(markdown.includes('valueId'), false)

  // Selecting again in the same Run opens a fresh connection with its own three subscriptions.
  const again = await session.startWidgetPicker(request)
  assert.equal(again.status, 'waiting')
  assert.equal(again.widget, null)
  assert.equal(again.error, null)
  const second = FakeVmSocket.instances[1]
  assert.notEqual(second, socket)
  assert.equal(socket.requests('streamListen').length, 3, 'the finished mode never re-subscribes')
  assert.deepEqual(second.requests('streamListen').map((frame) => frame.params?.streamId), ['Debug', 'ToolEvent', 'Isolate'])
  brain.tap(second)
  await settle()
  assert.equal(session.widgetPickerState(request).status, 'selected')
  assert.equal(second.readyState, 3)
  assert.equal(second.requests('streamCancel').length, 3)
})

test('a dropped VM connection reports one retryable error and a fresh selection recovers', async (t) => {
  const published: any[] = []
  const { session, brain, request } = await pickerSession(t, published)
  await session.startWidgetPicker(request)
  const socket = FakeVmSocket.instances[0]
  // The app (or the device) drops the connection while the mode is waiting.
  socket.drop()
  await settle()
  const failed = session.widgetPickerState(request)
  assert.equal(failed.status, 'error')
  assert.match(failed.error ?? '', /VM service connection closed/)
  assert.equal(failed.error?.includes('token=abc'), false, 'the service uri never reaches the panel')
  assert.equal(published.filter((snapshot) => snapshot.status === 'error').length, 1)
  assert.equal(socket.readyState, 3)
  // The dead connection reads nothing: the disable frame cannot be delivered and later taps of a
  // half-broken socket never reach the Inspector.
  const summariesBefore = brain.state.summaries
  socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 2, isolate: { id: 'isolates/1' } })
  await settle()
  assert.equal(brain.state.summaries, summariesBefore)

  // A retry opens a fresh connection and a new tap completes normally.
  const retry = await session.startWidgetPicker(request)
  assert.equal(retry.status, 'waiting')
  assert.equal(retry.error, null)
  const second = FakeVmSocket.instances[1]
  brain.tap(second)
  await settle()
  assert.equal(session.widgetPickerState(request).status, 'selected')
  assert.equal(published.at(-1)?.status, 'selected')
})

test('a run switch between selection start and the async result keeps stale events off the new card', async (t) => {
  const published: any[] = []
  const { session, children, brain, request, runId } = await pickerSession(t, published)
  await session.startWidgetPicker(request)
  const first = FakeVmSocket.instances[0]
  // The tap happens, but the summary answer of the old run is still in flight.
  brain.state.deferNextSummary = 1
  brain.tap(first)
  await flush()
  assert.equal(first.requests(SELECTED_SUMMARY).length, 1)

  // Run 1 stops while the read is pending; the picker must release its adapter with the run.
  const stop = session.control('stop')
  await flush()
  children[0].reply(true)
  children[0].event('app.stop', { appId: 'app-A' })
  children[0].close()
  await stop
  await settle()
  assert.equal(first.readyState, 3)

  // Run 2 starts and a new selection mode binds to it.
  await session.startRun()
  children[1].ready('app-B')
  children[1].event('app.debugPort', { appId: 'app-B', wsUri: 'http://127.0.0.1:8123/token=abc/' })
  await flush()
  const runId2 = session.snapshot().logHistory?.historyId
  assert.ok(runId2 && runId2 !== runId)
  const request2 = { workspaceId: 'A', packageName: '.', runId: runId2 }
  const waiting = await session.startWidgetPicker(request2)
  assert.equal(waiting.status, 'waiting')
  const second = FakeVmSocket.instances[1]
  assert.equal(second.requests(SELECTED_SUMMARY).length, 0)

  // The old run's late answer and its events cannot touch the new run's card.
  const deferred = brain.state.deferred[0]
  deferred.socket.message({ jsonrpc: '2.0', id: deferred.id, result: { result: { type: '_DiagnosticsNode', description: 'StaleWidget', valueId: 'stale', creationLocation: { file: brain.fileUri, line: 1, column: 1 } } } })
  first.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 9, isolate: { id: 'isolates/1' } })
  await settle()
  const card = session.widgetPickerState(request2)
  assert.equal(card.status, 'waiting')
  assert.equal(card.widget, null)
  assert.equal(JSON.stringify(published).includes('StaleWidget'), false)

  // The new run's own tap completes normally with the new context.
  brain.tap(second)
  await settle()
  const selected = session.widgetPickerState(request2)
  assert.equal(selected.status, 'selected')
  assert.equal(selected.context?.runId, runId2)
  assert.equal(second.requests(SELECTED_SUMMARY).at(-1)?.params?.isolateId, 'isolates/1')
})

test('hot reload keeps the picker waiting and hot restart rebinds selection to the fresh isolate', async (t) => {
  const { session, children, brain, request } = await pickerSession(t)
  await session.startWidgetPicker(request)
  const socket = FakeVmSocket.instances[0]
  const searchesBefore = socket.requests('getVM').length

  // Hot Reload keeps the same isolate alive: the selection mode just keeps waiting.
  const reload = session.control('reload')
  await flush()
  children[0].reply({ code: 0 })
  await reload
  await settle()
  assert.equal(session.widgetPickerState(request).status, 'waiting')
  assert.equal(socket.requests('getVM').length, searchesBefore)

  // Hot Restart: the UI isolate is replaced and announces itself over the Isolate stream.
  const restart = session.control('restart')
  await flush()
  assert.equal(children[0].sent.at(-1).params.fullRestart, true)
  children[0].reply({ code: 0 })
  await restart
  brain.state.isolate = 'isolates/2'
  socket.notify('Isolate', { type: 'Event', kind: 'IsolateStart', timestamp: 7, isolate: { id: 'isolates/2' } })
  await settle()
  const enables = socket.requests(INSPECTOR_SHOW).filter((frame) => frame.params?.enabled === true)
  assert.equal(enables.at(-1)?.params?.isolateId, 'isolates/2')

  // The tap after the restart is answered on the fresh isolate.
  brain.tap(socket, 'isolates/2')
  await settle()
  const card = session.widgetPickerState(request)
  assert.equal(card.status, 'selected')
  assert.equal(card.widget?.name, 'ElevatedButton')
  assert.equal(socket.requests(SELECTED_SUMMARY).at(-1)?.params?.isolateId, 'isolates/2')
})

test('session snapshot has one stable transport shape across workspace changes', async (t) => {
  const { session, focus } = await fixture(t)
  const idle = session.snapshot()
  assert.deepEqual(Object.keys(idle).sort(), ['build', 'canRerun', 'configuration', 'device', 'diagnostics', 'error', 'logHistory', 'logStream', 'logs', 'packageName', 'progress', 'projectNames', 'projects', 'session', 'state', 'tests', 'workspaceId'])
  assert.equal(idle.workspaceId, 'A')
  assert.equal(idle.build, null)
  assert.equal(idle.tests, null)
  assert.equal(idle.logStream, null)
  assert.equal(idle.device, null)
  focus('B')
  await flush()
  const switched = session.snapshot()
  assert.equal(switched.workspaceId, 'B')
  assert.equal(switched.build, null)
  assert.equal(switched.tests, null)
  assert.equal(switched.logStream, null)
})

test('Flutter Logs opens a reusable marker without persisting output or crossing workspaces', async t => {
  const opened: string[] = []
  const { session, children, focus, root } = await fixture(t, { hostCall(method, input) {
    assert.equal(method, 'editor.open'); assert.equal(input.workspaceId, 'A'); opened.push(input.path)
    return { opened: true }
  } })
  await session.startRun()
  children[0].ready('app-A')
  children[0].event('app.log', { log: 'sample entry' })
  const scope = { workspaceId: 'A', packageName: session.snapshot().packageName, runId: session.snapshot().logHistory!.historyId }
  await session.openLogEditor(scope)
  await session.openLogEditor(scope)
  assert.equal(opened[0], opened[1])
  assert.ok(opened[0].startsWith(join(realpathSync(root), '.dart_tool', 'Flutter Logs-')))
  const marker = readFileSync(opened[0], 'utf8')
  assert.match(marker, /^[a-f0-9]{64}$/)
  assert.deepEqual(session.logEditorContext(marker).scope, scope)
  assert.equal(session.runLogs({ ...scope, afterId: 0 }).records.at(-1)?.message, 'sample entry')
  await session.clearRunLogs(scope)
  assert.equal(session.logEditorContext(marker).lastId, null)
  writeFileSync(opened[0], 'do not overwrite')
  await assert.rejects(session.openLogEditor(scope), /Unexpected Flutter Logs/)
  assert.equal(readFileSync(opened[0], 'utf8'), 'do not overwrite')
  focus('B'); await flush()
  assert.equal(session.logEditorContext(marker).scope, null)
  await assert.rejects(session.openLogEditor(scope), /session changed/)
})

test('createApplication keeps the public Run lifecycle wired to its fake process', async (t) => {
  const { session, children } = await fixture(t)
  await session.startRun()
  const run = children[0]
  run.ready('app-A')
  run.event('app.debugPort', { appId: 'app-A', wsUri: 'http://127.0.0.1:1234/token=/' })
  assert.equal(session.snapshot().state, 'running')

  const restart = session.control('restart')
  await flush()
  assert.equal(run.sent.at(-1).method, 'app.restart')
  run.reply({ code: 0 })
  await restart

  const stop = session.control('stop')
  await flush()
  assert.equal(run.sent.at(-1).method, 'app.stop')
  run.reply(true)
  run.event('app.stop', { appId: 'app-A' })
  run.close()
  await stop
  assert.equal(session.snapshot().state, 'idle')
})

test('widget feedback additions do not alter the ordinary Run control lifecycle', async (t) => {
  const { session, children } = await fixture(t)
  await session.startRun()
  const run = children[0]
  run.ready('app-A')
  assert.equal(session.snapshot().state, 'running')
  const reload = session.control('reload')
  await flush(); run.reply({ code: 0 }); await reload
  const restart = session.control('restart')
  await flush(); run.reply({ code: 0 }); await restart
  const stop = session.control('stop')
  await flush(); run.reply(true); run.event('app.stop', { appId: 'app-A' }); run.close()
  await stop
  assert.equal(session.snapshot().state, 'idle')
  assert.equal(session.snapshot().logs.length, 0)
})

test('simultaneous Run refresh requests are serialized through one machine channel', async (t) => {
  const { session, children } = await fixture(t)
  await session.startRun()
  const run = children[0]
  run.ready('app-A')
  const first = session.control('reload')
  const second = session.control('restart')
  await flush()
  assert.equal(run.sent.filter((frame) => frame.method === 'app.restart').length, 1)
  assert.equal(run.sent.at(-1).params.fullRestart, false)
  run.reply({ code: 0 })
  await first
  await flush()
  assert.equal(run.sent.filter((frame) => frame.method === 'app.restart').length, 2)
  assert.equal(run.sent.at(-1).params.fullRestart, true)
  run.reply({ code: 0 })
  assert.equal(await second, 'Hot restart complete')
})

test('Run → DevTools → VM → Restart → Stop uses the public application path', async (t) => {
  const devtools = createDevToolsTestSupport()
  const { session, children, root } = await fixture(t, { devtools })
  await session.startRun()
  const run = children[0]
  run.ready('app-A')
  const sourceUri = 'http://127.0.0.1:1234/token/'
  run.event('app.debugPort', { appId: 'app-A', wsUri: sourceUri })
  assert.deepEqual(run.events.map(({ event }) => event), ['app.start', 'app.started', 'app.debugPort'])
  assert.equal(session.snapshot().state, 'running')

  await session.openDevToolsPage({ page: 'inspector', requiresDebugSession: true })
  await flush()
  await flush()
  assert.equal(devtools.toolingSessions.length, 1)
  assert.equal(devtools.dtd.closeCount, 0)
  assert.ok(devtools.dtd.handlers.has('Editor.getDevices'))
  assert.ok(devtools.dtd.handlers.has('Editor.getDebugSessions'))
  assert.deepEqual(devtools.dtd.workspaceRoots, [[pathToFileURL(root).toString()]])
  assert.ok(devtools.dtd.events.some(({ kind }) => kind === 'debugSessionStarted'))

  const sessions = await devtools.dtd.invoke('Editor', 'getDebugSessions')
  assert.equal(sessions.debugSessions[0].vmServiceUri, 'ws://127.0.0.1:1234/token/ws')
  assert.equal(devtools.dtd.vmRegistrations[0].action, 'register')
  assert.equal(devtools.dtd.vmRegistrations[0].uri, sourceUri)

  const restart = session.control('restart')
  await flush()
  assert.equal(run.sent.at(-1).method, 'app.restart')
  run.reply({ code: 0 })
  await restart
  run.event('app.debugPort', { appId: 'app-A', wsUri: sourceUri })
  await flush()
  assert.equal(devtools.dtd.vmRegistrations.filter(({ action }) => action === 'register').length, 1)

  const nextUri = 'http://127.0.0.1:5678/next/'
  run.event('app.debugPort', { appId: 'app-A', wsUri: nextUri })
  await flush()
  await flush()
  assert.deepEqual(devtools.dtd.vmRegistrations.slice(-2).map(({ action, uri }) => `${action}:${uri}`), [
    `unregister:${sourceUri}`, `register:${nextUri}`
  ])
  assert.ok(devtools.dtd.events.some(({ kind, data }) => kind === 'debugSessionChanged' && data.debugSession.vmServiceUri === 'ws://127.0.0.1:5678/next/ws'))

  const stop = session.control('stop')
  await flush()
  assert.equal(run.sent.at(-1).method, 'app.stop')
  run.reply(true)
  run.event('app.stop', { appId: 'app-A' })
  run.close()
  await stop
  await flush()
  await flush()
  assert.equal(session.snapshot().state, 'idle')
  assert.ok(devtools.dtd.events.some(({ kind, data }) => kind === 'debugSessionStopped' && data.debugSessionId === 'app-A'))
  assert.equal(devtools.dtd.vmRegistrations.at(-1)?.action, 'unregister')
  assert.equal((await devtools.dtd.invoke('Editor', 'getDebugSessions')).debugSessions.length, 0)
  session.dispose()
  await flush()
  assert.equal(devtools.toolingStops.length, 1)
})

test('DevTools resources and Editor callbacks follow workspace and package changes', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'devtools-context-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const paths = { A: join(root, 'workspace-a'), B: join(root, 'workspace-b') }
  for (const path of Object.values(paths)) mkdirSync(path, { recursive: true })
  writeFileSync(join(paths.A, 'pubspec.yaml'), 'name: app_a\ndependencies:\n  flutter:\n    sdk: flutter\n')
  mkdirSync(join(paths.A, 'lib'), { recursive: true })
  writeFileSync(join(paths.A, 'lib', 'main.dart'), 'void main() {}')
  for (const packageName of ['one', 'two']) {
    mkdirSync(join(paths.A, 'packages', packageName), { recursive: true })
    writeFileSync(join(paths.A, 'packages', packageName, 'pubspec.yaml'), `name: ${packageName}\ndependencies:\n  flutter:\n    sdk: flutter\n`)
  }
  writeFileSync(join(paths.B, 'pubspec.yaml'), 'name: app_b\ndependencies:\n  flutter:\n    sdk: flutter\n')
  mkdirSync(join(paths.B, 'lib'), { recursive: true })
  writeFileSync(join(paths.B, 'lib', 'main.dart'), 'void main() {}')
  let workspaceId = 'A'
  const children: ReturnType<typeof child>[] = []
  const devtools = createDevToolsTestSupport()
  const workspaces = Object.entries(paths).map(([id, path]) => ({ id, path, hostId: 'local' }))
  const orca = {
    storage: { get: async () => null, set: async () => {} },
    settings: { get: async (key) => key === 'sdkMode' ? 'flutter' : undefined },
    host: { call: async (method) => {
      if (method === 'workspace.readContext') return { workspaceId }
      if (method === 'workspace.list') return { workspaces }
      throw new Error(`Unexpected host method: ${method}`)
    } }
  }
  const session = createApplication(orca, () => {}, {
    devtools,
    spawnFlutter: () => { const proc = child(); children.push(proc); return proc }
  })
  await session.init()
  await session.startRun()
  const runA = children[0]
  runA.ready('app-A')
  runA.event('app.debugPort', { appId: 'app-A', wsUri: 'http://127.0.0.1:1234/a/' })
  await session.openSidebar()
  await session.widgetPreview()
  assert.equal(devtools.toolingSessions.length, 1)
  assert.equal(devtools.previewChildren.length, 1)
  const oldEditorDevices = devtools.dtds[0].handlers.get('Editor.getDevices')!

  workspaceId = 'B'
  session.focus('B')
  await session.context()
  await flush()
  assert.equal(devtools.toolingStops.length, 1)
  assert.deepEqual(devtools.previewKills, [7200])
  assert.equal(devtools.dtds[0].closeCount, 1)
  assert.equal(runA.sent.some((frame) => frame.method === 'app.stop'), false)
  assert.equal(devtools.toolingSessions.length, 1)
  await assert.rejects(() => oldEditorDevices({}), /Workspace changed/)

  await session.openSidebar()
  assert.equal(devtools.toolingSessions.length, 2)
  assert.notEqual(devtools.toolingSessions[0].client, devtools.toolingSessions[1].client)
  assert.equal(devtools.dtds[1].events.some(({ kind }) => kind === 'debugSessionStarted'), false)

  workspaceId = 'A'
  session.focus('A')
  await session.context()
  assert.equal(session.snapshot().session?.device, 'app-A')
  await session.openSidebar()
  await flush()
  await flush()
  assert.equal(devtools.toolingSessions.length, 3)
  assert.ok(devtools.dtds[2].events.some(({ kind }) => kind === 'debugSessionStarted'))
  const oldPackageEditorDevices = devtools.dtds[2].handlers.get('Editor.getDevices')!

  const stop = session.control('stop')
  await flush()
  runA.reply(true)
  runA.event('app.stop', { appId: 'app-A' })
  runA.close()
  await stop
  await session.selectPackage('packages/one', 'A')
  await session.widgetPreview()
  const previewBeforePackageChange = devtools.previewChildren.length
  await session.selectPackage('packages/two', 'A')
  assert.equal(devtools.previewKills.length, 2)
  assert.equal(devtools.previewChildren.length, previewBeforePackageChange)
  await assert.rejects(() => oldPackageEditorDevices({}), /Workspace changed/)
  await session.selectPackage('packages/one', 'A')
  await session.openSidebar()
  const toolingCount = devtools.toolingSessions.length
  await session.selectPackage('packages/one', 'A')
  assert.equal(devtools.toolingSessions.length, toolingCount)

  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  devtools.delayTooling(gate)
  workspaceId = 'B'
  session.focus('B')
  await session.context()
  const openedBeforePending = devtools.openedTabs.length
  const pending = session.openSidebar()
  await new Promise((resolve) => setImmediate(resolve))
  workspaceId = 'A'
  session.focus('A')
  await session.context()
  release()
  await assert.rejects(pending, /changed|cancelled|disposed/)
  assert.equal(devtools.openedTabs.length, openedBeforePending)
  session.dispose()
})

test('createApplication releases owned Run, DevTools, Preview and Log Stream resources exactly once', async (t) => {
  const devtools = createDevToolsTestSupport()
  const logChildren: Array<ReturnType<typeof child>> = []
  const logKills: number[] = []
  const { session, children, focus } = await fixture(t, {
    devtools,
    deviceCommands: {
      listDevices: async () => [{ id: 'emulator-1', name: 'Test emulator', platformType: 'android' }],
      execFile: async () => ({ stdout: '1' }),
      spawn: () => {
        const stream = child()
        logChildren.push(stream)
        return Object.assign(stream, { pid: 8000 + logChildren.length })
      },
      killStream: (pid) => {
        if (typeof pid === 'number') logKills.push(pid)
        const stream = logChildren.find((candidate) => candidate.pid === pid)
        stream?.emit('exit')
      }
    }
  })

  await session.startRun()
  const run = children[0]
  run.ready('app-A')
  run.event('app.debugPort', { appId: 'app-A', wsUri: 'http://127.0.0.1:1234/a/' })
  await session.selectDevice('emulator-1', 'A')
  await session.startLogStream({ workspaceId: 'A', id: 'emulator-1' })
  await session.openSidebar()
  const previews = await Promise.all([session.widgetPreview(), session.widgetPreview(), session.widgetPreview()])
  assert.equal(previews.length, 3)
  assert.equal(devtools.toolingSessions.length, 1)
  assert.equal(devtools.previewChildren.length, 1)
  assert.equal(logChildren.length, 1)
  assert.deepEqual(devtools.toolingSessions[0].pids, [7000, 7100])
  assert.equal(devtools.previewChildren[0].pid, 7200)
  assert.equal(logChildren[0].pid, 8001)
  assert.deepEqual(devtools.activeResources(), { tooling: [0], preview: [7200] })

  const firstClient = devtools.dtds[0]
  const oldEditorDevices = firstClient.handlers.get('Editor.getDevices')!
  firstClient.setOpen(false)
  await session.openSidebar()
  assert.equal(devtools.toolingSessions.length, 2)
  assert.deepEqual(devtools.toolingStops, [0])
  assert.deepEqual(devtools.previewKills, [7200])
  assert.deepEqual(devtools.activeResources(), { tooling: [1], preview: [] })
  assert.equal(session.snapshot().logStream.state, 'running')
  assert.equal(run.sent.some((frame) => frame.method === 'app.stop'), false)

  focus('B')
  await session.context()
  await assert.rejects(() => oldEditorDevices({}), /Workspace changed|cancelled/i)
  assert.deepEqual(devtools.activeResources(), { tooling: [], preview: [] })
  assert.equal(session.snapshot().logStream, null)
  assert.equal(run.sent.some((frame) => frame.method === 'app.stop'), false)
  focus('A')
  assert.equal(session.snapshot().logStream.state, 'running')
  assert.equal(session.snapshot().session?.device, 'app-A')
  focus('B')
  const tabsBeforeDispose = devtools.openedTabs.length
  session.dispose()
  session.dispose()
  const eventsAfterDispose = devtools.dtds.reduce((total, client) => total + client.events.length, 0)
  assert.deepEqual(devtools.activeResources(), { tooling: [], preview: [] })
  assert.equal(devtools.toolingStops.length, 2)
  assert.deepEqual(devtools.previewKills, [7200])
  assert.deepEqual(logKills, [8001])
  await assert.rejects(session.openSidebar(), /disposed|cancelled/i)
  await flush()
  assert.equal(devtools.openedTabs.length, tabsBeforeDispose)
  assert.equal(devtools.dtds.reduce((total, client) => total + client.events.length, 0), eventsAfterDispose)
})

test('DevTools can open before Run and Run remains independent when DevTools is absent', async (t) => {
  const devtools = createDevToolsTestSupport()
  const first = await fixture(t, { devtools })
  await first.session.openDevToolsPage({ page: 'editorSidebar' })
  await flush()
  assert.equal(devtools.toolingSessions.length, 1)
  await first.session.startRun()
  first.children[0].ready('app-before')
  first.children[0].close()

  const secondTools = createDevToolsTestSupport()
  const second = await fixture(t, { devtools: secondTools })
  await second.session.startRun()
  second.children[0].ready('app-without-devtools')
  assert.equal(secondTools.toolingSessions.length, 0)
  assert.equal(second.session.snapshot().state, 'running')
})

test('Run refuses a selected macOS device when the project has no macos platform', async (t) => {
  const { session } = await fixture(t, { deviceCommands: { listDevices: async () => [{ id: 'macos', name: 'macOS', platformType: 'macos' }] } })
  await session.selectDevice('macos', 'A')
  await assert.rejects(session.startRun(), /macos is not enabled/)
  assert.equal(session.snapshot().state, 'idle')
})

test('the l10n audit reads only the focused package', async (t) => {
  const { session, root } = await fixture(t)
  mkdirSync(join(root, 'lib/l10n'), { recursive: true })
  writeFileSync(join(root, 'lib/l10n/app_en.arb'), '{"hello":"Hello","bye":"Bye"}')
  writeFileSync(join(root, 'lib/l10n/app_ru.arb'), '{"hello":"Привет"}')
  const result = await session.localizations()
  assert.equal(result.workspaceId, 'A')
  assert.equal(result.packageName, '.')
  assert.deepEqual(result.locales[0].missing, ['bye'])
})

test('GPS and native logs revalidate the selected live emulator and reject stale workspace focus', async (t) => {
  const id = 'emulator-5554'
  let online = true
  let property = '1'
  const calls = []
  const deviceCommands = {
    listDevices: async () => online ? [{ id, name: 'Android Emulator', platformType: 'android' }] : [],
    execFile: async (file, args) => {
      calls.push({ file, args })
      if (args.includes('getprop')) return { stdout: property }
      if (args.includes('logcat')) return { stdout: 'Bearer sensitive\nAndroidRuntime: error' }
      return { stdout: '' }
    }
  }
  const { session, focus } = await fixture(t, { deviceCommands })
  await assert.rejects(session.setGps({ workspaceId: 'A', id, preset: 'london' }), /Select an emulator/)
  await session.selectDevice(id, 'A')
  property = '0'
  await assert.rejects(session.setGps({ workspaceId: 'A', id, preset: 'london' }), /only available/)
  assert.equal(calls.some(({ args }) => args.includes('geo')), false)
  property = '1'
  const gps = await session.setGps({ workspaceId: 'A', id, preset: 'london' })
  assert.match(gps, /GPS location set/)
  assert.ok(calls.some(({ args }) => args.includes('geo')))
  const logs = await session.deviceLogs({ workspaceId: 'A', id })
  assert.deepEqual(logs.lines, ['Bearer [redacted]', 'AndroidRuntime: error'])
  online = false
  await assert.rejects(session.deviceLogs({ workspaceId: 'A', id }), /no longer connected/)
  focus('B')
  await assert.rejects(session.setGps({ workspaceId: 'A', id, preset: 'london' }), /Workspace changed/)
})

test('the native log stream is owned by the worker, bounded and stops on demand', async (t) => {
  const id = 'emulator-5554'
  let online = true
  const spawned = []
  const deviceCommands = {
    listDevices: async () => online ? [{ id, name: 'Android Emulator', platformType: 'android' }] : [],
    execFile: async (file, args) => (args.includes('getprop') ? { stdout: '1' } : { stdout: '' }),
    killStream: () => {},
    spawn: () => {
      const proc = Object.assign(new EventEmitter(), { pid: 4242 + spawned.length, stdout: new PassThrough(), stderr: new PassThrough() })
      spawned.push(proc)
      return proc
    }
  }
  const { session, focus } = await fixture(t, { deviceCommands })
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /Select an emulator/)
  await session.selectDevice(id, 'A')
  const started = await session.startLogStream({ workspaceId: 'A', id })
  assert.match(started, /never sent/)
  assert.equal(session.snapshot().logStream.state, 'running')
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /already running/)
  const child = spawned[0]
  child.stdout.write('Bearer secret123\nAndroidRuntime: crash\n')
  await new Promise((resolve) => setTimeout(resolve, 400))
  const snap = session.snapshot().logStream
  assert.deepEqual(snap.lines, ['Bearer [redacted]', 'AndroidRuntime: crash'])
  assert.equal(snap.dropped, 0)
  assert.match(await session.stopLogStream('A'), /stopped/)
  assert.equal(session.snapshot().logStream.state, 'stopping')
  child.emit('exit')
  await flush()
  assert.equal(session.snapshot().logStream.state, 'stopped')
  assert.equal(session.snapshot().logStream.lines.length, 2, 'lines stay readable after stop')
  online = false
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /no longer connected/)
  online = true
  const again = await session.startLogStream({ workspaceId: 'A', id })
  assert.match(again, /never sent/)
  assert.equal(session.snapshot().logStream.lines.length, 0)
  spawned[1].emit('exit')
  focus('B')
  assert.equal(session.snapshot().logStream, null, 'another workspace does not inherit the stream')
  focus('A')
  await assert.rejects(session.startLogStream({ workspaceId: 'B', id }), /Workspace changed/)
  await assert.rejects(session.stopLogStream('B'), /No log stream is running/)
})

test('a double start is refused by the reserved slot and a failed start frees it', async (t) => {
  const id = 'emulator-5554'
  let online = true
  const spawned = []
  const deviceCommands = {
    listDevices: async () => online ? [{ id, name: 'Android Emulator', platformType: 'android' }] : [],
    execFile: async (file, args) => (args.includes('getprop') ? { stdout: '1' } : { stdout: '' }),
    killStream: () => {},
    spawn: () => {
      const proc = Object.assign(new EventEmitter(), { pid: 4300 + spawned.length, stdout: new PassThrough(), stderr: new PassThrough() })
      spawned.push(proc)
      return proc
    }
  }
  const { session } = await fixture(t, { deviceCommands })
  // A failed start (no emulator chosen yet) leaves the slot free, not a stuck placeholder.
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /Select an emulator/)
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /Select an emulator/)
  await session.selectDevice(id, 'A')
  // Two overlapping starts: the second is refused by the slot reserved before any await.
  const first = session.startLogStream({ workspaceId: 'A', id })
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /already running/)
  assert.match(await first, /never sent/)
  assert.equal(session.snapshot().logStream.state, 'running')
  spawned.at(-1).emit('exit')
  await flush()
  const second = session.startLogStream({ workspaceId: 'A', id })
  await assert.rejects(session.startLogStream({ workspaceId: 'A', id }), /already running/)
  assert.match(await second, /never sent/)
  spawned.at(-1).emit('exit')
})

test('AVD creation prepares an unexecuted terminal command for an installed image', async (t) => {
  const sdk = mkdtempSync(join(tmpdir(), 'avd-sdk-'))
  t.after(() => rmSync(sdk, { recursive: true, force: true }))
  mkdirSync(join(sdk, 'system-images/android-35/google_apis/arm64-v8a'), { recursive: true })
  mkdirSync(join(sdk, 'cmdline-tools/latest/bin'), { recursive: true })
  writeFileSync(join(sdk, 'system-images/android-35/google_apis/arm64-v8a/package.xml'), '<package/>')
  writeFileSync(join(sdk, 'cmdline-tools/latest/bin/avdmanager'), '')
  const calls = []
  const { session } = await fixture(t, {
    deviceCommands: { sdkRoot: () => sdk },
    hostCall: async (method, input) => { calls.push({ method, input }); return method === 'terminal.create' ? { terminalId: 'avd-terminal' } : {} }
  })
  const images = await session.androidImages()
  assert.equal(images.images.length, 1)
  await assert.rejects(session.prepareAvd({ workspaceId: 'A', name: 'Bad;name', image: images.images[0].id }), /AVD name/)
  assert.equal(calls.length, 0)
  assert.match(await session.prepareAvd({ workspaceId: 'A', name: 'Demo_35', image: images.images[0].id }), /press Enter/)
  assert.deepEqual(calls.map((call) => call.method), ['terminal.create', 'terminal.sendText', 'terminal.focus'])
  assert.equal(calls[0].input.command, undefined, 'creating a terminal never runs the command')
  assert.equal(calls[1].input.enter, false)
  assert.match(calls[1].input.text, /--name Demo_35/)
})

test('opening a remembered build folder revalidates the path and refuses a retargeted symlink', async (t) => {
  let history = null
  const calls = []
  const { session, root } = await fixture(t, {
    storage: { get: async (key) => key === 'buildHistory' ? history : null, set: async () => {} },
    deviceCommands: { execFile: async (file, args) => { calls.push({ file, args }); return { stdout: '' } } }
  })
  mkdirSync(join(root, 'build/web'), { recursive: true })
  history = { A: [{ packageName: '.', target: 'web', mode: 'release', state: 'success', directory: join(root, 'build/web') }] }
  assert.match(await session.openBuildDirectory({ workspaceId: 'A', packageName: '.', target: 'web', mode: 'release' }), /Opened/)
  assert.equal(calls.length, 1)
  await assert.rejects(session.openBuildDirectory({ workspaceId: 'B', packageName: '.', target: 'web', mode: 'release' }), /Project changed/)
  const outside = mkdtempSync(join(tmpdir(), 'outside-build-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  rmSync(join(root, 'build/web'), { recursive: true })
  symlinkSync(outside, join(root, 'build/web'))
  await assert.rejects(session.openBuildDirectory({ workspaceId: 'A', packageName: '.', target: 'web', mode: 'release' }), /outside this package/)
  assert.equal(calls.length, 1)
})

test('Build uses the selected launch configuration and rejects a removed one', async (t) => {
  const { session, children, root } = await fixture(t, { buildSpawn: true })
  mkdirSync(join(root, 'android'))
  mkdirSync(join(root, '.vscode'))
  writeFileSync(join(root, '.vscode', 'launch.json'), JSON.stringify({ configurations: [{ name: 'Release', type: 'dart', args: ['--flavor', 'release'] }] }))
  await session.selectConfiguration('Release', 'A')
  await session.startBuild({ workspaceId: 'A', packageName: '.', configuration: 'Release', target: 'apk', mode: 'debug' })
  assert.equal(children.length, 1)
  children[0].close(1)
  await flush()
  await assert.rejects(session.startBuild({ workspaceId: 'A', packageName: '.', configuration: 'Removed', target: 'apk', mode: 'debug' }), /Project or configuration changed/)
})

test('concurrent workspace builds keep independent history keys', async (t) => {
  const entries = new Map()
  const storage = { get: async (key) => entries.get(key), set: async (key, value) => {
    await new Promise((resolve) => setTimeout(resolve, 10))
    entries.set(key, value)
  } }
  const { session, children, root, focus } = await fixture(t, { storage, buildSpawn: true })
  mkdirSync(join(root, 'android'))
  await session.startBuild({ workspaceId: 'A', packageName: '.', configuration: null, target: 'apk', mode: 'debug' })
  focus('B')
  await session.context()
  await session.startBuild({ workspaceId: 'B', packageName: '.', configuration: null, target: 'apk', mode: 'debug' })
  children[0].close(1)
  children[1].close(1)
  await new Promise((resolve) => setTimeout(resolve, 50))
  const keys = [...entries.keys()].filter((key) => key.startsWith('buildHistory.'))
  assert.equal(keys.length, 2)
  assert.deepEqual(keys.map((key) => entries.get(key)[0].state), ['failed', 'failed'])
  assert.equal((await session.buildOptions()).history.length, 1)
})

test('rerun repeats the previous kind only after a run and stops the current one first', async (t) => {
  const { session, children } = await fixture(t)
  assert.equal(session.snapshot().canRerun, false)
  await assert.rejects(session.rerun(), /Nothing to rerun/)
  assert.equal(children.length, 0)
  await session.startRun('attach')
  assert.equal(session.snapshot().canRerun, true)
  children[0].ready('first')
  const rerun = session.rerun()
  await flush()
  assert.ok(children[0].sent.some((frame) => frame.method === 'app.stop' || frame.method === 'app.detach'))
  children[0].close()
  await rerun
  assert.equal(children.length, 2)
  assert.equal(session.snapshot().state, 'starting')
})

test('double Run is guarded and failed builds free the slot without parsing logs', async (t) => {
  const { session, children } = await fixture(t)
  const first = session.startRun()
  await assert.rejects(session.startRun(), /already active/)
  await first
  assert.equal(children.length, 1)
  children[0].stdout.write('Flutter run key commands.\n')
  assert.equal(session.snapshot().state, 'starting')
  children[0].event('app.log', { error: true, log: 'Compilation failed' })
  children[0].close(1)
  assert.equal(session.snapshot().state, 'idle')
  assert.equal(session.snapshot().error, 'Compilation failed')
  await session.startRun()
  children[1].ready('new')
  children[0].event('app.stop')
  assert.equal(session.snapshot().state, 'running')
})

test('Run and Build reserve one workspace while allowing another workspace to proceed', async (t) => {
  const { session, children, focus, root } = await fixture(t, { buildSpawn: true })
  mkdirSync(join(root, 'android'))
  await session.startBuild({ workspaceId: 'A', packageName: '.', configuration: null, target: 'apk', mode: 'debug' })
  await assert.rejects(session.startRun(), /local build/)
  focus('B')
  await session.context()
  await session.startRun()
  assert.equal(children.length, 2)
  await assert.rejects(session.startBuild({ workspaceId: 'B', packageName: '.', configuration: null, target: 'apk', mode: 'debug' }), /current run or build/)
  children[0].close(1)
  children[1].close(1)
})

test('the widget summary tree comes from the focused running app only', async (t) => {
  // A scripted VM service connection, in the shape recorded on a live app.
  const calls = []
  const client = {
    call: (method, params) => {
      calls.push({ method, params })
      if (method === 'getVM') return Promise.resolve({ isolates: [{ id: 'i1' }] })
      if (method === 'getIsolate') return Promise.resolve({ extensionRPCs: ['ext.flutter.inspector.getRootWidgetSummaryTree'] })
      if (method === 'ext.flutter.inspector.isWidgetTreeReady') return Promise.resolve({ result: true })
      if (method === 'ext.flutter.inspector.getRootWidgetSummaryTree') {
        return Promise.resolve({ result: { description: '[root]', creationLocation: { name: 'RootWidget' }, children: [
          { description: 'MainApp', creationLocation: { name: 'MainApp', file: pathToFileURL(join(root, 'lib/main.dart')).href, line: 4 }, children: [] }
        ] } })
      }
      return Promise.resolve({})
    },
    close: () => {}
  }
  const { session, children, root } = await fixture(t, { widgetConnect: async () => client })
  await assert.rejects(session.widgetTree(), /Nothing is running/)
  await session.startRun()
  children[0].ready('app-A')
  children[0].event('app.debugPort', { appId: 'app-A', wsUri: 'ws://127.0.0.1:1234/private/ws' })
  const result = await session.widgetTree()
  assert.equal(result.workspaceId, 'A')
  assert.equal(result.truncated, false)
  assert.equal(result.root.name, 'RootWidget')
  const main = result.root.children[0]
  assert.equal(main.file, join(root, 'lib/main.dart'))
  assert.equal(main.line, 4)
  assert.match(calls.find(({ method }) => method === 'ext.flutter.inspector.isWidgetTreeReady').params.objectGroup, /^oft-/)
  // Release has no widget tree: the inspector is not compiled into release builds.
  children[0].close()
  await session.startRun('runRelease')
  children[1].ready('app-B', 'release')
  children[1].event('app.debugPort', { appId: 'app-B', wsUri: 'ws://127.0.0.1:1234/private/ws' })
  await assert.rejects(session.widgetTree(), /debug or profile/)
})

test('two workspaces can run and acknowledge reload and restart independently', async (t) => {
  const { session, children, focus } = await fixture(t)
  await session.startRun()
  const a = children[0]
  a.ready('app-A')
  const reload = session.control('reload')
  await flush()
  focus('B')
  assert.equal(session.snapshot().state, 'idle')
  await assert.rejects(session.control('reload'), /Nothing is running/)
  await session.startRun('attach')
  const b = children[1]
  b.ready('app-B')
  assert.equal(session.snapshot().workspaceId, 'B')
  assert.equal(session.snapshot().session.device, 'app-B')
  const restart = session.control('restart')
  await flush()
  assert.equal(a.sent[0].params.appId, 'app-A')
  assert.equal(a.sent[0].params.fullRestart, false)
  assert.equal(b.sent[0].params.appId, 'app-B')
  assert.equal(b.sent[0].params.fullRestart, true)
  a.reply({ code: 0 })
  assert.match(await reload, /complete/)
  b.reply({ code: 0 }, 999)
  assert.equal(session.snapshot().state, 'restarting')
  b.reply({ code: 1, message: 'Compile error' })
  await assert.rejects(restart, /Compile error/)
  assert.equal(session.snapshot().error, 'Compile error')
  focus('A')
  assert.equal(session.snapshot().error, '')
  assert.equal(session.snapshot().state, 'running')
  const stop = session.control('stop')
  await flush()
  assert.equal(a.sent.at(-1).method, 'app.stop')
  a.reply(true)
  a.event('app.stop', { appId: 'app-A' })
  a.close()
  await stop
  focus('B')
  assert.equal(session.snapshot().state, 'running')
  assert.equal(session.snapshot().session.device, 'app-B')
})

test('save follows workspace, root and original process; release cannot reload', async (t) => {
  const { session, children, root } = await fixture(t)
  await session.startRun()
  children[0].ready('old')
  const save = { workspaceId: 'A', path: join(root, 'lib/main.dart') }
  assert.equal(session.reloadForSave({ ...save, workspaceId: 'B' }), null)
  assert.equal(session.reloadForSave({ ...save, path: join(root, '../other.dart') }), null)
  const reload = session.reloadForSave(save)
  const result = reload()
  assert.equal(children[0].sent[0].params.reason, 'save')
  assert.equal(children[0].sent[0].params.fullRestart, true)
  children[0].reply({ code: 0 })
  await result
  children[0].close()
  await session.startRun('runRelease')
  children[1].ready('new', 'release')
  await reload()
  assert.equal(session.reloadForSave(save), null)
  await assert.rejects(session.control('reload'), /does not support/)
  assert.deepEqual(children[1].sent, [])
})

test('partial machine frames, progress, port and output stay scoped to the current app', () => {
  const proc = child()
  const machine = new FlutterMachine({ file: 'flutter', argv: [] }, () => {}, () => proc)
  machine.start()
  proc.stdout.write('[{"event":"app.star')
  proc.stdout.write('t","params":{"appId":"A"}}]\n')
  proc.event('app.started', { appId: 'other' })
  assert.equal(machine.state, 'starting')
  proc.event('app.progress', { appId: 'A', message: 'Building' })
  assert.equal(machine.progress, 'Building')
  proc.event('app.debugPort', { appId: 'A', wsUri: 'ws://127.0.0.1:1234/private/ws' })
  assert.equal(machine.links.vmService, 'ws://127.0.0.1:1234/private/ws')
  const endpoint = 'https://api.example.test/v1/items?q=a%20b&page=3&page=5'
  proc.event('app.log', { appId: 'A', log: `flutter: ║ ${endpoint}` })
  assert.equal(machine.logs.at(-1), `flutter: ║ ${endpoint}`)
  proc.event('app.log', { appId: 'A', log: 'http://user:pass@localhost:8080/api?access_token=hidden&limit=2#id_token=hidden' })
  assert.equal(machine.logs.at(-1), 'http://[redacted]@localhost:8080/api?access_token=[redacted]&limit=2#id_token=[redacted]')
  proc.stdout.write(`flutter: ║ ${endpoint}\n`)
  assert.equal(machine.logs.at(-1), `flutter: ║ ${endpoint}`)
  proc.event('daemon.logMessage', { message: `flutter: GET ${endpoint}` })
  assert.equal(machine.logs.at(-1), `flutter: GET ${endpoint}`)
  proc.event('daemon.logMessage', { message: endpoint })
  assert.equal(machine.logs.at(-1), '[link]')
  proc.event('app.log', { appId: 'A', log: 'http://127.0.0.1:1234/private/' })
  assert.equal(machine.logs.at(-1), '[link]')
  proc.event('app.log', { appId: 'A', log: 'Application finished. ws://localhost:1234/private/ws' })
  assert.doesNotMatch(machine.logs.at(-1), /private/)
  assert.equal(machine.state, 'starting')
  proc.close(1)
})

test('a failing preparation command never starts Flutter', async () => {
  const proc = child()
  const calls = []
  const machine = new FlutterMachine({ preCommand: './prepare', file: 'flutter', argv: [] }, () => {}, (file) => { calls.push(file); return proc })
  machine.start()
  proc.close(1)
  await machine.closed
  assert.deepEqual(calls, ['./prepare'])
  assert.match(machine.error, /Pre-launch task/)
})

test('pre-launch tasks receive launch env and time out without starting Flutter', async () => {
  const proc = child()
  const calls = []
  const machine = new FlutterMachine({ preCommand: './prepare', preCwd: '/tmp', env: { FLAVOR: 'demo' }, file: 'flutter', argv: [] }, () => {},
    (file, args, options) => { calls.push({ file, args, options }); return proc }, 90_000, 15)
  machine.start()
  assert.equal(calls[0].options.env.FLAVOR, 'demo')
  assert.equal(calls[0].options.cwd, '/tmp')
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(machine.state, 'stopping')
  proc.close(1)
  await machine.closed
  assert.match(machine.error, /Pre-launch task timed out/)
  assert.equal(calls.length, 1)
})

test('stop during startup cancels the original child and releases the workspace', async (t) => {
  const { session, children } = await fixture(t)
  await session.startRun()
  const stopping = session.control('stop')
  await flush()
  assert.equal(session.snapshot().state, 'stopping')
  children[0].close(1)
  await stopping
  await session.startRun()
  assert.equal(children.length, 2)
})

test('missing or malformed confirmation never reports success, and exit rejects pending requests', async () => {
  const proc = child()
  const machine = new FlutterMachine({ file: 'flutter', argv: [] }, () => {}, () => proc, 25)
  machine.start()
  proc.ready('debug')
  await assert.rejects(machine.restart(false), /no confirmation/)
  const retry = machine.restart(true)
  proc.reply({ code: 0 }, 1)
  proc.reply({})
  await assert.rejects(retry, /did not confirm/)
  const interrupted = machine.restart(false)
  proc.close(1)
  await assert.rejects(interrupted, /exited/)
  assert.equal(machine.pending.size, 0)
})
