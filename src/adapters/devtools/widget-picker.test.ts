import assert from 'node:assert/strict'
import test from 'node:test'
import { WidgetPickerAdapter, normalizeParentChain, normalizeSelectedWidget, navigationSource, PARENT_CHAIN, SELECTED_SUMMARY, SELECTED_WIDGET, DISPOSE_GROUP, INSPECTOR_SHOW } from './widget-picker.ts'

const source = { file: 'file:///workspace/lib/main.dart', line: 42, column: 7 }
const extensionRPCs = [INSPECTOR_SHOW, SELECTED_SUMMARY, SELECTED_WIDGET, PARENT_CHAIN]

function fakeClient(overrides: Record<string, (params: Record<string, unknown>) => unknown> = {}) {
  const calls: Array<{ method: string, params: Record<string, unknown> }> = []
  const handlers = new Map<string, (event: any) => void>()
  let closeCount = 0
  const client = {
    calls,
    call(method: string, params: Record<string, unknown> = {}) {
      calls.push({ method, params })
      if (overrides[method]) return Promise.resolve(overrides[method](params))
      if (method === 'getVM') return Promise.resolve({ isolates: [{ id: 'ui' }] })
      if (method === 'getIsolate') return Promise.resolve({ extensionRPCs })
      return Promise.resolve({})
    },
    listen(stream: string, handler: (event: any) => void) {
      calls.push({ method: 'streamListen', params: { streamId: stream } })
      handlers.set(stream, handler)
      return Promise.resolve(() => handlers.delete(stream))
    },
    close() { closeCount++ },
    emit(stream: string, eventKind: string, eventData: unknown) {
      handlers.get(stream)?.({ streamId: stream, eventKind, eventData })
    }
  }
  return { ...client, get closeCount() { return closeCount }, listenerCount: () => handlers.size }
}

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))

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

test('navigation source only accepts flutter inspector events and normalizes coordinates', () => {
  assert.deepEqual(navigationSource({ source: 'flutter.inspector', data: { uri: 'file:///workspace/lib/main.dart', line: 8, column: 3 } }), { file: '/workspace/lib/main.dart', line: 8, column: 3 })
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
  const picker = new WidgetPickerAdapter({ connect: async () => client as any })
  await picker.start('http://127.0.0.1:1234/token=/')
  client.emit('Debug', 'Inspect', { isolateId: 'ui' })
  await wait()
  assert.equal(client.calls.some((call) => call.method === INSPECTOR_SHOW && call.params.enabled === false), false)
  await picker.cancel()
})

test('duplicate Inspect and navigate events produce one current result and navigation is only a fallback', async () => {
  const client = fakeClient({
    [SELECTED_SUMMARY]: () => ({ result: { description: 'Text' } }),
    [SELECTED_WIDGET]: () => ({ result: { description: 'Text' } })
  })
  const selected: any[] = []
  const picker = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await picker.start('http://127.0.0.1:1234/token=/')
  client.emit('ToolEvent', 'navigate', { isolateId: 'ui', source: 'flutter.inspector', data: { uri: 'file:///workspace/lib/main.dart', line: 9, column: 2 } })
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
    getIsolate: () => ({ extensionRPCs: [INSPECTOR_SHOW, SELECTED_SUMMARY, SELECTED_WIDGET] })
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
    [SELECTED_WIDGET]: () => ({ valueId: 'value-1', description: 'ElevatedButton', creationLocation: source })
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
    fileUri: 'file:///workspace/lib/main.dart',
    line: 42,
    column: 12,
    isolate: { id: 'ui' }
  })
  await wait()
  assert.equal(client.calls.some((call) => call.method === SELECTED_SUMMARY && call.params.isolateId === 'ui'), true)
  // Legacy string isolate representations keep matching too.
  await picker.cancel()
  const second = new WidgetPickerAdapter({ connect: async () => client as any, onSelected: (widget) => selected.push(widget) })
  await second.start('http://127.0.0.1:1234/token=/')
  client.emit('Debug', 'Inspect', { isolateId: 'ui', objectId: 'legacy' })
  await wait()
  assert.equal(selected.length, 2)
  await second.cancel()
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
