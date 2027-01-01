import assert from 'node:assert/strict'
import test from 'node:test'
import { createVmClient } from './vm.ts'
import { WidgetPickerAdapter, normalizeParentChain, normalizeSelectedWidget, navigationSource, SELECTION_TIMEOUT, PARENT_CHAIN, SELECTED_SUMMARY, SELECTED_WIDGET, DISPOSE_GROUP, INSPECTOR_SHOW } from './widget-picker.ts'

const source = { file: 'file:///workspace/lib/main.dart', line: 42, column: 7 }
const extensionRPCs = [INSPECTOR_SHOW, SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN]

function fakeClient(overrides: Record<string, (params: Record<string, unknown>) => unknown> = {}) {
  const calls: Array<{ method: string, params: Record<string, unknown> }> = []
  const handlers = new Map<string, (event: any) => void>()
  const closeListeners = new Set<() => void>()
  let closeCount = 0
  let closed = false
  const client = {
    calls,
    call(method: string, params: Record<string, unknown> = {}, options: { timeout?: number } = {}) {
      calls.push({ method, params, options })
      let result: Promise<unknown>
      if (overrides[method]) result = Promise.resolve(overrides[method](params))
      else if (method === 'getVM') result = Promise.resolve({ isolates: [{ id: 'ui' }] })
      else if (method === 'getIsolate') result = Promise.resolve({ extensionRPCs })
      else result = Promise.resolve({})
      // The real vm.ts client bounds every call through VmCallOptions.timeout; mirror that here.
      if (options.timeout !== undefined) {
        result = Promise.race([result, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('VM service request timed out')), options.timeout).unref?.())])
      }
      return result
    },
    listen(stream: string, handler: (event: any) => void) {
      calls.push({ method: 'streamListen', params: { streamId: stream } })
      handlers.set(stream, handler)
      return Promise.resolve(() => handlers.delete(stream))
    },
    onClose(handler: () => void) { closeListeners.add(handler); return () => closeListeners.delete(handler) },
    close() {
      // Mirrors the real client: one idempotent shutdown that notifies handlers exactly once.
      if (closed) return
      closed = true
      closeCount++
      for (const handler of [...closeListeners]) handler()
    },
    // A remote disconnect: the picker never called close() itself.
    drop() {
      if (closed) return
      closed = true
      for (const handler of [...closeListeners]) handler()
    },
    emit(stream: string, eventKind: string, eventData: unknown) {
      handlers.get(stream)?.({ streamId: stream, eventKind, eventData })
    }
  }
  return { ...client, get closeCount() { return closeCount }, listenerCount: () => handlers.size }
}

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))

test('widget visual uses the live selection before disposal, with text fallback when disabled', async () => {
  for (const enabled of [true, false]) {
    const client = fakeClient({
      [SELECTED_SUMMARY]: () => ({result: {valueId: 'v', description:'Button', creationLocation:source}}),
      'ext.flutter.inspector.getLayoutExplorerNode': () => ({result:{size:{width:'80',height:'42'}}}),
      'ext.flutter.inspector.screenshot': () => ({result:'aW1hZ2U='})
    })
    const selected = []
    const adapter = new WidgetPickerAdapter({connect:async()=>client,onSelected:widget=>{selected.push(widget)},visual:{enabled:async()=>enabled,save:async bytes=>Buffer.from(bytes).toString()}})
    await adapter.start('mock'); client.emit('Debug','Inspect',{}); await wait()
    assert.equal(selected.length,1)
    assert.equal(selected[0].visualId,enabled?'image':undefined)
    assert.deepEqual(selected[0].size,enabled?{width:80,height:42}:undefined)
    assert.equal(client.calls.filter(c=>c.method.endsWith('.screenshot')).length,enabled?1:0)
    await adapter.cancel()
  }
})

test('missing selection extensions reject startup instead of leaving a disconnected picker waiting', async () => {
  const client = fakeClient({ getIsolate: () => ({ extensionRPCs: [INSPECTOR_SHOW] }) })
  const picker = new WidgetPickerAdapter({ connect: async () => client })
  await assert.rejects(picker.start('mock'), /selection is not available/)
  assert.equal(client.calls.some(call => call.method === INSPECTOR_SHOW), false)
})

test('a delayed summary from the old isolate cannot complete the new selection', async () => {
  let id = 'ui'
  let release!: (value: unknown) => void
  const delayed = new Promise(resolve => { release = resolve })
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id }] }),
    [SELECTED_SUMMARY]: params => params.isolateId === 'ui' ? delayed : { result: { description: 'Fresh', creationLocation: source } }
  })
  const names: string[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client, onSelected: widget => { names.push(widget.name) } })
  await picker.start('mock')
  client.emit('Debug', 'Inspect', { isolateId: id })
  id = 'next'
  client.emit('Isolate', 'IsolateStart', { isolate: { id } })
  await wait()
  release({ result: { description: 'Old', creationLocation: source } })
  await wait()
  assert.deepEqual(names, [])
  client.emit('Debug', 'Inspect', { isolateId: id })
  await wait()
  assert.deepEqual(names, ['Fresh'])
  await picker.cancel()
})

// A scripted WebSocket for the real `createVmClient`: JSON-RPC requests are answered by a
// Flutter-shaped brain and notifications carry the real `params.event` envelopes, so the adapter
// is exercised over the actual wire decoding instead of direct handler calls.
class FakeProtocolSocket {
  static instances: FakeProtocolSocket[] = []
  static brain: ((frame: { id: number; method: string; params: Record<string, unknown> }) => unknown) | null = null
  static OPEN = 1
  readyState = 0
  sent: string[] = []
  private handlers = new Map<string, Set<(event?: unknown) => void>>()
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeProtocolSocket.instances.push(this)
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
    if (typeof frame.id !== 'number' || !FakeProtocolSocket.brain) return
    const result = FakeProtocolSocket.brain({ id: frame.id, method: frame.method, params: frame.params ?? {} })
    if (result !== undefined) this.message({ jsonrpc: '2.0', id: frame.id, result })
  }
  close() { this.readyState = 3; this.emit('close') }
  emit(kind: string, event: unknown = {}) { for (const handler of this.handlers.get(kind) ?? []) handler(event) }
  open() { this.readyState = FakeProtocolSocket.OPEN; this.emit('open') }
  message(value: unknown) { this.emit('message', { data: JSON.stringify(value) }) }
  notify(streamId: string, event: Record<string, unknown>) { this.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId, event } }) }
  requests(method: string) {
    return this.sent.map((raw) => JSON.parse(raw) as { method: string; params?: Record<string, unknown> }).filter((frame) => frame.method === method)
  }
}

test('through the real VM client the adapter reads a realistic tap with exact frames and full cleanup', async () => {
  FakeProtocolSocket.instances = []
  const originalWebSocket = globalThis.WebSocket
  globalThis.WebSocket = FakeProtocolSocket as unknown as typeof WebSocket
  try {
    const fileUri = 'file:///workspace/lib/main.dart'
    const extensions = [INSPECTOR_SHOW, SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN]
    const state = { selectionOn: false, chainArgs: [] as string[], disposed: [] as string[] }
    FakeProtocolSocket.brain = (frame) => {
      const { method, params } = frame
      if (method === 'getVM') return { isolates: [{ id: 'isolates/9' }] }
      if (method === 'getIsolate') return { extensionRPCs: extensions }
      if (method === 'streamListen' || method === 'streamCancel') return {}
      if (method === INSPECTOR_SHOW) {
        if (params.enabled === undefined) return { enabled: state.selectionOn }
        state.selectionOn = params.enabled === true
        return { enabled: state.selectionOn }
      }
      if (method === SELECTED_SUMMARY) return { result: { description: 'ElevatedButton', valueId: 'button' } }
      if (method === SELECTED_WIDGET) return { result: { description: 'ElevatedButton', valueId: 'button', creationLocation: { file: fileUri, line: 42, column: 12 } } }
      if (method === PARENT_CHAIN) {
        state.chainArgs.push(String(params.arg))
        return { result: [
          { node: { description: 'LoginScreen', valueId: 'root' }, children: [], childIndex: 0 },
          { node: { description: 'Column', valueId: 'column', creationLocation: { file: fileUri, line: 30, column: 7 } }, children: [
            { description: 'Text', valueId: 'sibling' },
            { description: 'ElevatedButton', valueId: 'button' }
          ], childIndex: 1 },
          { node: { description: 'ElevatedButton', valueId: 'button' }, children: [], childIndex: -1 }
        ] }
      }
      if (method === DISPOSE_GROUP) { state.disposed.push(String(params.objectGroup)); return {} }
      return {}
    }
    const selected: any[] = []
    const errors: Error[] = []
    const picker = new WidgetPickerAdapter({ connect: (uri) => createVmClient(uri), onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
    await picker.start('http://127.0.0.1:8123/token=abc/')
    const socket = FakeProtocolSocket.instances[0]
    assert.equal(socket.url, 'ws://127.0.0.1:8123/token=abc/ws')
    assert.deepEqual(socket.requests('streamListen').map((frame) => frame.params?.streamId), ['Debug', 'ToolEvent', 'Isolate'])
    for (const raw of socket.sent) assert.equal((JSON.parse(raw) as { jsonrpc?: string }).jsonrpc, '2.0')
    // The same tap Flutter emits in production: the navigate extension event, then Debug/Inspect.
    socket.notify('ToolEvent', { type: 'Event', kind: 'Extension', extensionKind: 'navigate', extensionData: { source: 'flutter.inspector', fileUri, line: 42, column: 12 }, isolate: { id: 'isolates/9' } })
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 1, inspectObject: 'button', isolate: { id: 'isolates/9' } })
    await wait()
    assert.equal(errors.length, 0)
    assert.deepEqual(selected, [{
      name: 'ElevatedButton',
      source: { file: '/workspace/lib/main.dart', line: 42, column: 12 },
      parents: [
        { name: 'Column', source: { file: '/workspace/lib/main.dart', line: 30, column: 7 } },
        { name: 'LoginScreen', source: null }
      ]
    }])
    const chain = socket.requests(PARENT_CHAIN).at(-1)
    const widget = socket.requests(SELECTED_WIDGET).at(-1)
    assert.equal(chain?.params?.arg, 'button')
    assert.equal(chain?.params?.isolateId, 'isolates/9')
    assert.equal('arg' in (widget?.params ?? {}), false)
    const groups = [SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN].map((method) => socket.requests(method).at(-1)?.params?.objectGroup)
    assert.equal(new Set(groups).size, 3)
    assert.deepEqual([...state.disposed].sort(), [...groups].sort())
    assert.ok(socket.requests(INSPECTOR_SHOW).some((frame) => frame.params?.enabled === false))
    // The successful selection closed the mode's connection and unsubscribed its streams.
    assert.equal(socket.readyState, 3)
    assert.equal(socket.requests('streamCancel').length, 3)
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('normalizers accept JSON strings and result wrappers without leaking VM identifiers', () => {
  const summary = JSON.stringify({ result: { valueId: 'secret-id', description: 'Button', creationLocation: source } })
  const parents = { result: JSON.stringify([{ valueId: 'p1', description: 'Column', creationLocation: { ...source, line: 20 } }, { description: 'Padding' }]) }
  const result = normalizeSelectedWidget(summary, JSON.stringify({ result: { valueId: 'secret-id', description: 'Button', creationLocation: source } }), parents)
  assert.deepEqual(result, {
    name: 'Button',
    source: { file: '/workspace/lib/main.dart', line: 42, column: 7 },
    parents: [
      { name: 'Column', source: { file: '/workspace/lib/main.dart', line: 20, column: 7 } },
      { name: 'Padding', source: null }
    ]
  })
  assert.equal(JSON.stringify(result).includes('secret-id'), false)
})

test('parent normalization handles inspector elements, bounds depth, and never inherits child coordinates', () => {
  const result = normalizeParentChain({ parentChain: [{ element: { description: 'Parent', creationLocation: source } }, { description: 'Child' }] })
  assert.equal(result[0].name, 'Parent')
  assert.deepEqual(result[1].source, null)
  assert.ok(normalizeParentChain(Array.from({ length: 40 }, (_, index) => ({ description: `P${index}` }))).length <= 32)
})

test('Flutter 3.50.1 getParentChain: parents come from node fields, siblings never leak', () => {
  // The regression answer of _getParentChain: path steps wrap the diagnostic node in `node` and
  // list the step's own subwidgets (siblings of the selection) in `children`.
  const chain = {
    result: [
      { node: { description: 'LoginScreen', valueId: 'root' }, children: [], childIndex: 0 },
      { node: { description: 'Column', valueId: 'column', creationLocation: { ...source, line: 30 } }, children: [
        { description: 'Text', valueId: 'sibling' },
        { description: 'ElevatedButton', valueId: 'button' }
      ], childIndex: 1 },
      { node: { description: 'ElevatedButton', valueId: 'button' }, children: [], childIndex: -1 }
    ]
  }
  const summary = { result: { description: 'ElevatedButton', valueId: 'button' } }
  const result = normalizeSelectedWidget(summary, undefined, chain)
  // Nearest parent first, the selected widget is not its own parent, and the sibling Text of the
  // Column step is nowhere in the chain.
  assert.deepEqual(result?.parents, [
    { name: 'Column', source: { file: '/workspace/lib/main.dart', line: 30, column: 7 } },
    { name: 'LoginScreen', source: null }
  ])
  const json = JSON.stringify(result)
  assert.equal(json.includes('sibling'), false)
  assert.equal(json.includes('"valueId"'), false)
  assert.equal(json.includes('"objectId"'), false)
  assert.equal(json.includes('"childIndex"'), false)
})

test('repeated parent names sharing one creation location stay distinct widgets', () => {
  // Two Padding rows built by the same call site: equal names and coordinates never merge them.
  const row = { file: 'file:///workspace/lib/list.dart', line: 9, column: 5 }
  const chain = {
    result: [
      { node: { description: 'Padding', valueId: 'pad-1', creationLocation: row }, children: [], childIndex: 0 },
      { node: { description: 'Padding', valueId: 'pad-2', creationLocation: row }, children: [], childIndex: 1 },
      { node: { description: 'ListItem', valueId: 'item' }, children: [], childIndex: -1 }
    ]
  }
  const result = normalizeSelectedWidget({ result: { description: 'Text', valueId: 'text' } }, undefined, chain)
  assert.deepEqual(result?.parents, [
    { name: 'ListItem', source: null },
    { name: 'Padding', source: { file: '/workspace/lib/list.dart', line: 9, column: 5 } },
    { name: 'Padding', source: { file: '/workspace/lib/list.dart', line: 9, column: 5 } }
  ])
})

test('depth limiting keeps the parents nearest to the selected widget, not the root start', () => {
  const steps = Array.from({ length: 40 }, (_, index) => ({ node: { description: `L${index}`, valueId: `id-${index}` }, children: [], childIndex: index }))
  steps.push({ node: { description: 'Leaf', valueId: 'leaf' }, children: [], childIndex: -1 })
  const result = normalizeSelectedWidget({ result: { description: 'Leaf', valueId: 'leaf' } }, undefined, { result: steps })
  assert.ok(result)
  assert.equal(result.parents.length, 32)
  assert.equal(result.parents[0].name, 'L39')
  assert.equal(result.parents[31].name, 'L8')
  assert.equal(result.parents.some((parent) => parent.name === 'L0'), false)
})

test('the selected widget is excluded from its own parents by the detailed node identity too', () => {
  // The summary carries no widget object id, so the chain was queried by the detailed node's one.
  const chain = {
    result: [
      { node: { description: 'Column', valueId: 'column' }, children: [], childIndex: 0 },
      { node: { description: 'Text', valueId: 'text-obj' }, children: [], childIndex: -1 }
    ]
  }
  const result = normalizeSelectedWidget({ result: { description: 'Text' } }, { result: { description: 'Text', valueId: 'text-obj' } }, chain)
  assert.deepEqual(result?.parents, [{ name: 'Column', source: null }])
})

test('navigation source only accepts flutter inspector events and normalizes coordinates', () => {
  assert.deepEqual(navigationSource({ source: 'flutter.inspector', data: { uri: 'file:///workspace/lib/main.dart', line: 8, column: 3 } }), { file: '/workspace/lib/main.dart', line: 8, column: 3 })
  // The real ToolEvent/navigate payload: fileUri wins over legacy keys and decodes escaped characters.
  assert.deepEqual(navigationSource({ source: 'flutter.inspector', fileUri: 'file:///workspace/lib/%D0%B1%D0%BB%D0%BE%D0%BA/main.dart', line: 42, column: 12 }), { file: '/workspace/lib/блок/main.dart', line: 42, column: 12 })
  assert.deepEqual(navigationSource({ fileUri: '/abs/lib/main.dart', line: 2 }), { file: '/abs/lib/main.dart', line: 2, column: null })
  // An unreadable path is refused instead of inventing coordinates; legacy keys keep working.
  assert.equal(navigationSource({ fileUri: 'file:///workspace/\0evil.dart', line: 1 }), null)
  assert.equal(navigationSource({ fileUri: 'file://\x01nope', line: 1 }), null)
  assert.deepEqual(navigationSource({ uri: 'file:///workspace/lib/main.dart', line: 3, column: 1 }), { file: '/workspace/lib/main.dart', line: 3, column: 1 })
})

test('navigation coordinates merge in both arrival orders of one tap and a previous tap is never reused', async () => {
  // Detail reads hang until released, so navigate events land while a read is in flight.
  let release: (() => void) | undefined
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => new Promise((resolve) => { release = () => resolve({ result: { description: 'Text' } }) }),
    [SELECTED_WIDGET]: () => ({ result: { description: 'Text' } })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('ws://127.0.0.1:1/ws')
  // Inspect first, navigate afterwards: both belong to one tap and must merge.
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait(20)
  client.emit('ToolEvent', 'navigate', { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/main.dart', line: 9, column: 2, isolate: { id: 'ui' } })
  await wait(20)
  release?.()
  await wait()
  assert.equal(selected.length, 1)
  assert.deepEqual(selected[0].source, { file: '/workspace/lib/main.dart', line: 9, column: 2 })
  assert.equal(client.calls.filter((call) => call.method === SELECTED_SUMMARY).length, 1)
  await picker.cancel()

  // A previous tap's navigation must not become the source of a newer selection that has none.
  let count2 = 0
  const client2 = fakeClient({
    [SELECTED_SUMMARY]: () => { count2++; return count2 === 1 ? null : { result: { description: 'Text' } } },
    [SELECTED_WIDGET]: () => count2 === 1 ? null : { result: { description: 'Text' } }
  })
  const selected2: any[] = []
  const picker2 = new WidgetPickerAdapter({ connect: async () => client2 as any, onSelected: (widget) => selected2.push(widget) })
  await picker2.start('ws://127.0.0.1:1/ws')
  // Tap 1 posts navigate coordinates but the app answers with no selection yet (mode keeps waiting).
  client2.emit('ToolEvent', 'navigate', { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/old.dart', line: 1, column: 1, isolate: { id: 'ui' } })
  await wait(80)
  // Tap 2 selects a widget without any creationLocation and without a navigate event.
  client2.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-2' })
  await wait()
  assert.equal(selected2.length, 1)
  assert.equal(selected2[0].source, null)
  await picker2.cancel()
})

test('picker subscribes before enabling inspector, reads selection and disposes every object group', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [{ description: 'Column', creationLocation: { ...source, line: 10 } }, { description: 'Scaffold' }] })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  const showIndex = client.calls.findIndex((call) => call.method === INSPECTOR_SHOW && call.params.enabled === true)
  assert.ok(showIndex > 0)
  assert.equal(client.calls.slice(0, showIndex).some((call) => call.method === 'streamListen'), true)
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected[0].name, 'ElevatedButton')
  assert.equal(selected[0].parents[0].name, 'Column')
  const groups = client.calls.filter((call) => [SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN].includes(call.method)).map((call) => call.params.objectGroup)
  assert.equal(new Set(groups).size, 3)
  const disposed = client.calls.filter((call) => call.method === DISPOSE_GROUP).map((call) => call.params.objectGroup)
  assert.deepEqual(new Set(disposed), new Set(groups))
  await picker.cancel()
})

test('Inspector RPCs use exact arguments: no previousSelectionId, the selected object valueId for parents, bounded waits', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-2', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [{ description: 'Column', valueId: 'column' }] })
  })
  const picker = new WidgetPickerAdapter({ connect: async () => client as any })
  await picker.start('http://127.0.0.1:1234/token=/')
  const before = client.calls.length
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  const read = client.calls.slice(before)
  const summary = read.find((call) => call.method === SELECTED_SUMMARY)
  const widget = read.find((call) => call.method === SELECTED_WIDGET)
  const chain = read.find((call) => call.method === PARENT_CHAIN)
  const disposes = read.filter((call) => call.method === DISPOSE_GROUP)
  assert.ok(summary && widget && chain)
  // getSelectedSummaryWidget and getSelectedWidget take only the isolate and a fresh object group:
  // the summary valueId is never sent back as an unverified previousSelectionId.
  assert.deepEqual(summary.params, { isolateId: 'ui', objectGroup: summary.params.objectGroup })
  assert.deepEqual(widget.params, { isolateId: 'ui', objectGroup: widget.params.objectGroup })
  assert.equal('arg' in widget.params, false)
  // getParentChain follows the primary selected node: the summary object's valueId, not the detailed
  // diagnostics node's own identifier.
  assert.deepEqual(chain.params, { isolateId: 'ui', arg: 'value-1', objectGroup: chain.params.objectGroup })
  assert.equal(new Set([summary.params.objectGroup, widget.params.objectGroup, chain.params.objectGroup]).size, 3)
  assert.equal(disposes.length, 3)
  const groups = [summary.params.objectGroup, widget.params.objectGroup, chain.params.objectGroup]
  for (const dispose of disposes) {
    assert.deepEqual(dispose.params, { isolateId: 'ui', objectGroup: dispose.params.objectGroup })
    assert.equal(groups.includes(dispose.params.objectGroup), true)
  }
  // Every Inspector read and dispose is bounded by the existing VmCallOptions.timeout mechanism.
  for (const call of [summary, widget, chain, ...disposes]) assert.deepEqual(call.options, { timeout: SELECTION_TIMEOUT })
  await picker.cancel()
})

test('parents follow the primary node: the summary valueId first, otherwise the detailed selected node', async () => {
  const client = fakeClient({
    // The summary node carries no widget object id; the detailed selected node does.
    [SELECTED_SUMMARY]: () => ({ result: { description: 'Text' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-2', description: 'Text' } }),
    [PARENT_CHAIN]: () => ({ result: [{ description: 'Column', valueId: 'column' }] })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-2' })
  await wait()
  const chain = client.calls.find((call) => call.method === PARENT_CHAIN)
  assert.ok(chain)
  assert.equal(chain.params.arg, 'value-2')
  assert.deepEqual(chain.params, { isolateId: 'ui', arg: 'value-2', objectGroup: chain.params.objectGroup })
  assert.equal(selected[0].parents[0].name, 'Column')
  await picker.cancel()
})

test('without a usable summary the detailed selected node still delivers the widget', async () => {
  const client = fakeClient({
    // Nothing selected in the summary answer (the expected "no selection yet" shape).
    [SELECTED_SUMMARY]: () => null,
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-2', description: 'Text', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })
  const selected: any[] = []
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-2' })
  await wait()
  assert.equal(errors.length, 0)
  assert.equal(selected.length, 1)
  assert.equal(selected[0].name, 'Text')
  assert.deepEqual(selected[0].source, { file: '/workspace/lib/main.dart', line: 42, column: 7 })
  const disposed = client.calls.filter((call) => call.method === DISPOSE_GROUP)
  assert.equal(disposed.length, 3)
  await picker.cancel()
})

test('a failing detailed or parent read keeps the already usable summary node', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [SELECTED_WIDGET]: () => Promise.reject(new Error('getSelectedWidget exploded')),
    [PARENT_CHAIN]: () => Promise.reject(new Error('getParentChain: not registered'))
  })
  const selected: any[] = []
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  // Optional extras failed, but the main node and its own coordinates are not lost.
  assert.equal(selected.length, 1)
  assert.equal(selected[0].name, 'ElevatedButton')
  assert.deepEqual(selected[0].source, { file: '/workspace/lib/main.dart', line: 42, column: 7 })
  assert.deepEqual(selected[0].parents, [])
  // Optional-part failures are not protocol errors of the selection itself.
  assert.equal(errors.length, 0)
  const disposed = client.calls.filter((call) => call.method === DISPOSE_GROUP)
  assert.equal(disposed.length, 3)
  await picker.cancel()
})

test('repeated starts leave one active subscription set and cancel removes every listener', async () => {
  const clients: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => { const client = fakeClient(); clients.push(client); return client as any } })
  await picker.start('ws://first')
  await picker.start('ws://second')
  assert.equal(clients[0].listenerCount(), 0)
  assert.equal(clients[0].closeCount, 1)
  assert.equal(clients[1].listenerCount(), 3)
  await picker.cancel()
  assert.equal(clients[1].listenerCount(), 0)
  assert.equal(clients[1].closeCount, 1)
})

test('an externally enabled Inspector remains enabled after selection completes', async () => {
  const client = fakeClient({ [INSPECTOR_SHOW]: (params) => params.enabled === undefined ? { enabled: true } : {} })
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onError: (error) => errors.push(error) })
  await picker.start('http://127.0.0.1:1234/token=/')
  client.emit('Debug', 'Inspect', { isolateId: 'ui' })
  await wait()
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), false)
  await picker.cancel()
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), false)
  assert.equal(errors.length, 0)
  // The same holds for an unexpected disconnect: an externally enabled Inspector stays on.
  client.drop()
  await wait()
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), false)
})

test('duplicate Inspect and navigate events produce one current result and navigation is only a fallback', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { description: 'Text' } }),
    [SELECTED_WIDGET]: () => ({ result: { description: 'Text' } })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  // The Task 2 normalized navigate shape: extensionData on top of eventData with the nested isolate.
  client.emit('ToolEvent', 'navigate', { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/main.dart', line: 9, column: 2, isolate: { id: 'ui' } })
  client.emit('Debug', 'Inspect', { isolateId: 'ui' })
  await wait()
  assert.equal(selected.length, 1)
  assert.deepEqual(selected[0].source, { file: '/workspace/lib/main.dart', line: 9, column: 2 })
  assert.equal(client.calls.filter((call) => call.method === SELECTED_SUMMARY).length, 1)
  await picker.cancel()
})

test('a stale response cannot replace a newer selection and missing parent support is harmless', async () => {
  let releaseFirst: (() => void) | undefined
  let count = 0
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => {
      count++
      if (count === 1) return new Promise((resolve) => { releaseFirst = () => resolve({ result: { description: 'Old' } }) })
      return { result: { description: 'New' } }
    },
    [SELECTED_WIDGET]: () => ({ result: { description: count === 1 ? 'Old' : 'New' } }),
    // A missing getParentChain extension rejects like any unregistered VM service call.
    [PARENT_CHAIN]: () => Promise.reject(new Error('VM service error'))
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'old' })
  await wait(80)
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'new' })
  await wait()
  releaseFirst?.()
  await wait()
  assert.equal(selected.length, 1)
  assert.equal(selected[0].name, 'New')
  await picker.cancel()
})

test('real protocol envelopes: foreign isolates are ignored, nested and string isolate forms match', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  // Real Debug/Inspect envelope with a nested isolate reference from another isolate: ignored.
  client.emit('Debug', 'Inspect', { type: 'Event', kind: 'Inspect', timestamp: 1, isolate: { id: 'other' } })
  await wait(80)
  assert.equal(selected.length, 0)
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY), false)
  // The matching nested `event.isolate.id` from the real protocol starts the selection.
  client.emit('Debug', 'Inspect', { type: 'Event', kind: 'Inspect', timestamp: 2, isolate: { id: 'ui' } })
  await wait()
  assert.equal(selected.length, 1)
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY && call.params.isolateId === 'ui'), true)
  await picker.cancel()
})

test('normalized navigate events reach the picker, foreign sources and isolates do not', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton' } }),
    [SELECTED_WIDGET]: () => ({ valueId: 'value-1', description: 'ElevatedButton' })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  // The normalized ToolEvent/navigate representation: extensionData spread on top of eventData
  // with the original isolate kept, as produced by the VM client decoder.
  client.emit('ToolEvent', 'navigate', {
    source: 'other.tool',
    fileUri: 'file:///workspace/lib/other.dart',
    line: 1,
    column: 1,
    isolate: { id: 'ui' }
  })
  await wait(80)
  assert.equal(selected.length, 0)
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY), false)
  client.emit('ToolEvent', 'navigate', {
    source: 'flutter.inspector',
    fileUri: 'file:///workspace/lib/%D0%B1%D0%BB%D0%BE%D0%BA/main.dart',
    line: 42,
    column: 12,
    isolate: { id: 'ui' }
  })
  await wait()
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY && call.params.isolateId === 'ui'), true)
  // The selected node has no creationLocation: the delivered coordinates come from fileUri.
  assert.deepEqual(selected[selected.length - 1]?.source, { file: '/workspace/lib/блок/main.dart', line: 42, column: 12 })
  // Legacy string isolate representations keep matching too.
  await picker.cancel()
  const second = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await second.start('http://127.0.0.1:1234/token=/')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'legacy' })
  await wait()
  assert.equal(selected.length, 2)
  await second.cancel()
})

test('a rejecting summary read is reported without leaking the service uri and never invents coordinates', async () => {
  let count = 0
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => {
      count++
      if (count === 1) return Promise.reject(new Error('failed for http://127.0.0.1:8123/token=SECRET/'))
      return { result: { description: 'Text' } }
    },
    [SELECTED_WIDGET]: () => ({ result: { description: 'Text' } })
  })
  const selected: any[] = []
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  // A systematic Inspector failure is not silenced, and it never produces a widget with a made-up source.
  assert.equal(selected.length, 0)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].message.includes('SECRET'), false)
  assert.equal(errors[0].message.includes('127.0.0.1'), false)
  assert.match(errors[0].message, /\[redacted\]/)
  assert.equal(client.calls.filter((call) => call.method === DISPOSE_GROUP).length, 3)
  // The mode stays usable: a later tap reads again and delivers normally.
  await wait(80)
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected.length, 1)
  assert.equal(selected[0].source, null)
  await picker.cancel()
})

test('a new selection emitting the identical event payload is read again', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected.length, 1)
  // The successful selection ends the mode; starting it again and tapping the very same widget
  // emits an identical Inspect payload that must be read, not deduplicated away.
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected.length, 2)
  await picker.cancel()
})

test('a hanging Inspector extension read times out instead of waiting forever', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => new Promise(() => {})
  })
  const errors: Error[] = []
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, timeout: 20, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait(60)
  // The bounded wait reports the stalled read instead of leaving the mode hanging, and every
  // created object group is still disposed.
  assert.equal(selected.length, 0)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /timed out/)
  assert.equal(client.calls.filter((call) => call.method === DISPOSE_GROUP).length, 3)
  // The mode survives a stalled read so the user can tap or cancel instead of restarting.
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), false)
  await picker.cancel()
})

test('an IsolateStart event rebinds only to an isolate providing Flutter Inspector extensions', async () => {
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'bg' }, { id: 'ui' }] }),
    getIsolate: (params) => params.isolateId === 'bg'
      ? { extensionRPCs: ['ext.some.background.service'] }
      : { extensionRPCs },
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })
  const picker = new WidgetPickerAdapter({ connect: async () => client as any })
  await picker.start('http://127.0.0.1:1234/token=/')
  // A background isolate starts (real envelope): the picker must not bind to it.
  client.emit('Isolate', 'IsolateStart', { type: 'Event', kind: 'IsolateStart', timestamp: 5, isolate: { id: 'bg' } })
  await wait()
  // After a Hot Restart the UI isolate provides the Inspector extensions again and stays bound.
  client.emit('Isolate', 'IsolateStart', { type: 'Event', kind: 'IsolateStart', timestamp: 6, isolate: { id: 'ui' } })
  await wait()
  client.emit('Debug', 'Inspect', { type: 'Event', kind: 'Inspect', isolate: { id: 'ui' } })
  await wait()
  const summaries = client.calls.filter((call) => call.method === SELECTED_SUMMARY)
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].params.isolateId, 'ui')
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY && call.params.isolateId === 'bg'), false)
  const enables = client.calls.filter((call) => call.method === INSPECTOR_SHOW && call.params.enabled === true)
  assert.equal(enables.every((call) => call.params.isolateId === 'ui'), true)
  await picker.cancel()
})

test('a remote disconnect reports one error, ends the mode and disables the owned Inspector', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { description: 'Text' } }),
    [SELECTED_WIDGET]: () => ({ result: { description: 'Text' } })
  })
  const errors: Error[] = []
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.drop()
  await wait()
  // The unexpected break reaches the panel as a controlled, retryable error.
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /connection closed/)
  assert.equal(errors[0].message.includes('ws://'), false)
  // The mode is over: later events on the dead connection read nothing, and the owned Inspector
  // is switched off while object groups are disposed by the cancel path.
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected.length, 0)
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY), false)
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), true)
  // Repeated disconnects and close attempts stay idempotent.
  client.drop()
  await picker.cancel()
  assert.equal(errors.length, 1)
})

test('normal completion and user cancel never report a connection error', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-1', description: 'ElevatedButton', creationLocation: source } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })
  const errors: Error[] = []
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget), onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'value-1' })
  await wait()
  assert.equal(selected.length, 1)
  // The successful selection ends the mode by closing the connection itself: no error.
  await wait()
  assert.equal(errors.length, 0)
  await picker.cancel()
  assert.equal(errors.length, 0)
})

test('a cancel during the connection attempt stops the finished start from enabling the Inspector', async () => {
  const client = fakeClient()
  let release: (() => void) | undefined
  const picker = new WidgetPickerAdapter({ connect: () => new Promise<VmClient>((resolve) => { release = () => resolve(client as any) }) })
  const pending = picker.start('ws://127.0.0.1:1/ws')
  await wait()
  await picker.cancel()
  release?.()
  await pending
  await wait()
  // The late async operation closes its surplus client without subscribing or enabling anything.
  assert.equal(client.calls.some((call) => call.method === 'streamListen'), false)
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW), false)
  assert.equal(client.closeCount, 1)
})

test('a new selection after a disconnect error starts clean without stale events or coordinates', async () => {
  // The first run's Inspector answers with the expected "nothing selected yet" while the user's
  // navigation event has already arrived; the second run completes a real selection.
  const clients = [fakeClient({ [SELECTED_SUMMARY]: () => null, [SELECTED_WIDGET]: () => null }), fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { valueId: 'value-2', description: 'Text' } }),
    [SELECTED_WIDGET]: () => ({ result: { valueId: 'value-2', description: 'Text' } }),
    [PARENT_CHAIN]: () => ({ result: [] })
  })]
  let next = 0
  const errors: Error[] = []
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({
    connect: async () => clients[next++] as any,
    onSelected: (widget) => selected.push(widget),
    onError: (error) => errors.push(error)
  })
  await picker.start('ws://127.0.0.1:1/ws')
  // The first run collects navigation coordinates but never completes a selection.
  clients[0].emit('ToolEvent', 'navigate', { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/old.dart', line: 1, column: 1, isolate: { id: 'ui' } })
  await wait(80)
  clients[0].drop()
  await wait()
  assert.equal(errors.length, 1)
  // Reconnection: a new mode run with a fresh client.
  await picker.start('ws://127.0.0.1:1/ws')
  // A late event from the dead first connection must not touch the new run.
  clients[0].emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'old' })
  clients[0].emit('ToolEvent', 'navigate', { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/older.dart', line: 2, column: 2, isolate: { id: 'ui' } })
  await wait(80)
  assert.equal(selected.length, 0)
  assert.equal(clients[1].calls.some((call) => call.method === SELECTED_SUMMARY), false)
  // The fresh tap on the new connection delivers a widget without the old navigation fallback.
  clients[1].emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'new' })
  await wait()
  assert.equal(selected.length, 1)
  assert.equal(selected[0].source, null)
  await picker.cancel()
})

test('unrecoverable Inspector after restart ends the mode once without endless retries', async () => {
  let uiAlive = true
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: uiAlive ? 'ui' : 'bg' }] }),
    getIsolate: (params) => params.isolateId === 'ui' && uiAlive ? { extensionRPCs } : { extensionRPCs: ['ext.some.other.service'] }
  })
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  // After Hot Restart the old UI isolate is gone and the new one lacks the Inspector extensions.
  uiAlive = false
  client.emit('Isolate', 'IsolateStart', { type: 'Event', kind: 'IsolateStart', isolate: { id: 'bg' } })
  await wait()
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /unavailable after restart/)
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), true)
  // The mode is finished: no repeated recovery attempts and no further Inspector searches.
  const reads = client.calls.filter((call) => call.method === 'getVM').length
  await wait(30)
  client.emit('Isolate', 'IsolateStart', { type: 'Event', kind: 'IsolateStart', isolate: { id: 'bg' } })
  await wait()
  assert.equal(client.calls.filter((call) => call.method === 'getVM').length, reads)
  assert.equal(errors.length, 1)
  await picker.cancel()
})

test('a rebind to an isolate without the full Inspector extension set ends the mode', async () => {
  let uiExtensions = extensionRPCs
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'ui' }] }),
    getIsolate: () => ({ extensionRPCs: uiExtensions })
  })
  const errors: Error[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onError: (error) => errors.push(error) })
  await picker.start('ws://127.0.0.1:1/ws')
  const enablesBefore = client.calls.filter((call) => call.method === INSPECTOR_SHOW && call.params.enabled === true).length
  // Hot Restart: the UI isolate comes back but registered only part of the Inspector extensions.
  uiExtensions = [INSPECTOR_SHOW]
  client.emit('Isolate', 'IsolateStart', { type: 'Event', kind: 'IsolateStart', isolate: { id: 'ui' } })
  await wait(20)
  // The incomplete isolate must not become the bound one: the mode ends with a retryable error
  // instead of enabling selection on an isolate that cannot answer the reads.
  assert.equal(client.calls.filter((call) => call.method === INSPECTOR_SHOW && call.params.enabled === true).length, enablesBefore)
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), true)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /unavailable after restart/)
  await picker.cancel()
})
