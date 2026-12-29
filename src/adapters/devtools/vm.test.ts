import assert from 'node:assert/strict'
import test from 'node:test'
import { createVmClient, VM_STREAMS, vmWsUrl, type VmEvent } from './vm.ts'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  static OPEN = 1
  readyState = 0
  sent: string[] = []
  private handlers = new Map<string, Set<(event?: unknown) => void>>()

  readonly url: string
  constructor(url: string) { this.url = url; FakeWebSocket.instances.push(this) }
  addEventListener(kind: string, handler: (event?: unknown) => void) {
    const handlers = this.handlers.get(kind) ?? new Set()
    handlers.add(handler)
    this.handlers.set(kind, handlers)
  }
  send(value: string) { this.sent.push(value) }
  close() { this.readyState = 3; this.emit('close') }
  emit(kind: string, event: unknown = {}) { for (const handler of this.handlers.get(kind) ?? []) handler(event) }
  open() { this.readyState = FakeWebSocket.OPEN; this.emit('open') }
  message(value: unknown) { this.emit('message', { data: JSON.stringify(value) }) }
  raw(value: string) { this.emit('message', { data: value }) }
  // Dart VM Service notifications wrap the event in `params.event`.
  notify(streamId: string, event: Record<string, unknown>) {
    this.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId, event } })
  }
  request(method: string) {
    const sent = JSON.parse(this.sent.at(-1)!) as { id: number; method: string }
    assert.equal(sent.method, method)
    return sent.id
  }
  requests(method: string) {
    return this.sent.map((raw) => JSON.parse(raw) as { method: string; params?: Record<string, unknown> }).filter((frame) => frame.method === method)
  }
}

const originalWebSocket = globalThis.WebSocket

const subscribe = async (
  client: Awaited<ReturnType<typeof createVmClient>>,
  socket: FakeWebSocket,
  streamId: string,
  handler: (event: VmEvent) => void
): Promise<() => void> => {
  const listening = client.listen(streamId, handler)
  const listenId = socket.request('streamListen')
  socket.message({ jsonrpc: '2.0', id: listenId, result: {} })
  return await listening
}

const openClient = async (): Promise<{ client: Awaited<ReturnType<typeof createVmClient>>; socket: FakeWebSocket }> => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  const connecting = createVmClient('http://127.0.0.1:1234/TOKEN=/')
  const socket = FakeWebSocket.instances[0]
  socket.open()
  return { client: await connecting, socket }
}

test('vm client keeps concurrent RPC replies and decoded stream notifications on one connection', async () => {
  const { client, socket } = await openClient()
  try {
    assert.deepEqual(VM_STREAMS, ['Debug', 'ToolEvent', 'Isolate', 'Extension'])

    const debug: VmEvent[] = []
    const remove = await subscribe(client, socket, 'Debug', (event) => debug.push(event))
    // Real Dart VM Service notification: the event is wrapped in `params.event`.
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 1, isolate: { id: 'isolates/123' } })
    assert.deepEqual(debug, [{
      streamId: 'Debug',
      eventKind: 'Inspect',
      eventData: { type: 'Event', kind: 'Inspect', timestamp: 1, isolate: { id: 'isolates/123' } }
    }])

    // Notifications arriving between a request and its reply must not break `id` routing.
    const first = client.call('getVM')
    const second = client.call('getIsolate', { isolateId: 'isolates/123' })
    const lastTwo = socket.sent.slice(-2).map((raw) => JSON.parse(raw) as { id: number; method: string })
    assert.deepEqual(lastTwo.map((item) => item.method), ['getVM', 'getIsolate'])
    const firstId = lastTwo[0].id
    const secondId = lastTwo[1].id
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 2, isolate: { id: 'isolates/123' } })
    socket.notify('NoSuchStream', { type: 'Event', kind: 'Inspect', isolate: { id: 'isolates/123' } })
    socket.message({ jsonrpc: '2.0', id: secondId, result: { extensionRPCs: [] } })
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 3, isolate: { id: 'isolates/123' } })
    socket.message({ jsonrpc: '2.0', id: firstId, result: { isolates: [{ id: 'isolates/123' }] } })
    assert.deepEqual(await first, { isolates: [{ id: 'isolates/123' }] })
    assert.deepEqual(await second, { extensionRPCs: [] })
    assert.equal(debug.length, 3)
    assert.deepEqual(debug.map((event) => (event.eventData as { timestamp: number }).timestamp), [1, 2, 3])

    remove()
    const cancelId = socket.request('streamCancel')
    socket.message({ jsonrpc: '2.0', id: cancelId, result: {} })
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('vm client decodes extension, isolate lifecycle and legacy events, dropping incomplete ones', async () => {
  const { client, socket } = await openClient()
  try {
    const toolEvents: VmEvent[] = []
    const isolates: VmEvent[] = []
    await subscribe(client, socket, 'ToolEvent', (event) => toolEvents.push(event))
    await subscribe(client, socket, 'Isolate', (event) => isolates.push(event))

    // Flutter posts navigation as a protocol Extension event: extensionKind becomes the
    // effective kind, extensionData the payload, and the isolate stays available for filtering.
    socket.notify('ToolEvent', {
      type: 'Event',
      kind: 'Extension',
      extensionKind: 'navigate',
      extensionData: { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/main.dart', line: 42, column: 12 },
      isolate: { id: 'isolates/123' }
    })
    assert.deepEqual(toolEvents, [{
      streamId: 'ToolEvent',
      eventKind: 'navigate',
      eventData: {
        source: 'flutter.inspector',
        fileUri: 'file:///workspace/lib/main.dart',
        line: 42,
        column: 12,
        isolate: { id: 'isolates/123' }
      }
    }])

    // Isolate lifecycle events (Hot Restart spawns a new isolate) keep their standard kind.
    socket.notify('Isolate', { type: 'Event', kind: 'IsolateStart', timestamp: 2, isolate: { id: 'isolates/124' } })
    socket.notify('Isolate', { type: 'Event', kind: 'IsolateReload', timestamp: 3, isolate: { id: 'isolates/124' } })
    socket.notify('Isolate', { type: 'Event', kind: 'IsolateExit', timestamp: 4, isolate: { id: 'isolates/123' } })
    assert.deepEqual(isolates.map((event) => event.eventKind), ['IsolateStart', 'IsolateReload', 'IsolateExit'])
    assert.deepEqual(isolates[0]?.eventData, { type: 'Event', kind: 'IsolateStart', timestamp: 2, isolate: { id: 'isolates/124' } })

    // The legacy flat notification shape stays supported as a fallback.
    const debug: VmEvent[] = []
    await subscribe(client, socket, 'Debug', (event) => debug.push(event))
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Debug', eventKind: 'Inspect', eventData: { isolateId: 'i1' } } })
    assert.deepEqual(debug, [{ streamId: 'Debug', eventKind: 'Inspect', eventData: { isolateId: 'i1' } }])

    // Incomplete real events, empty kinds, missing data and invalid JSON are never dispatched.
    socket.notify('Debug', { type: 'Event', timestamp: 5, isolate: { id: 'isolates/123' } })
    socket.notify('Debug', { type: 'Event', kind: 'Extension', extensionData: {}, isolate: { id: 'isolates/123' } })
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Debug', eventKind: '', eventData: {} } })
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Debug', eventKind: 'Inspect' } })
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { event: { type: 'Event', kind: 'Inspect' } } })
    socket.message({ jsonrpc: '2.0', method: 'streamNotify' })
    socket.raw('this is not json')
    // Well-formed notifications still pass: a minimal standard event and a full one.
    socket.notify('Debug', { type: 'Event', kind: 'Inspect' })
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 6, isolate: { id: 'isolates/123' } })
    assert.deepEqual(debug.map((event) => event.eventKind), ['Inspect', 'Inspect', 'Inspect'])
    assert.deepEqual(debug[1], { streamId: 'Debug', eventKind: 'Inspect', eventData: { type: 'Event', kind: 'Inspect' } })
    assert.deepEqual(debug[2], { streamId: 'Debug', eventKind: 'Inspect', eventData: { type: 'Event', kind: 'Inspect', timestamp: 6, isolate: { id: 'isolates/123' } } })
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('a remote close after a successful connection notifies onClose exactly once and fails pending calls', async () => {
  const { client, socket } = await openClient()
  try {
    let closes = 0
    const remove = client.onClose?.(() => { closes++ })
    const pending = client.call('slow')
    // The real remote disconnect sequence: a socket error event followed by the close event.
    socket.emit('error')
    socket.close()
    await assert.rejects(pending, /connection closed/)
    // Exactly one notification no matter how error and close queue up.
    assert.equal(closes, 1)
    remove?.()
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('explicit and repeated close still notify onClose handlers only once', async () => {
  const { client, socket } = await openClient()
  try {
    let closes = 0
    const remove = client.onClose?.(() => { closes++ })
    client.close()
    client.close()
    socket.close()
    assert.equal(closes, 1)
    remove?.()
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('a connection closed before open rejects the connection attempt', async () => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  try {
    const connecting = createVmClient('http://127.0.0.1:1234/TOKEN=/')
    const socket = FakeWebSocket.instances[0]
    socket.close()
    await assert.rejects(connecting, /Could not connect to the VM service/)
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('the connection attempt is bounded and closes the socket instead of waiting forever', async () => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  try {
    const connecting = createVmClient('http://127.0.0.1:1234/TOKEN=/', { connectTimeout: 20 })
    const socket = FakeWebSocket.instances[0]
    await assert.rejects(connecting, /Could not connect to the VM service/)
    // No socket resource is left in the connecting state after the bounded wait.
    assert.equal(socket.readyState, 3)
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('vm client rejects pending calls on close and supports cancellation and reconnect', async () => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  try {
    const firstConnecting = createVmClient('ws://127.0.0.1:1234/TOKEN=/ws')
    const first = FakeWebSocket.instances[0]
    first.open()
    const firstClient = await firstConnecting
    const pending = firstClient.call('slow')
    first.close()
    await assert.rejects(pending, /connection closed/)

    const secondConnecting = createVmClient('http://localhost:4321/secret/')
    const second = FakeWebSocket.instances[1]
    second.open()
    const secondClient = await secondConnecting
    const controller = new AbortController()
    const cancelled = secondClient.call('cancelled', {}, { signal: controller.signal })
    controller.abort()
    await assert.rejects(cancelled, /cancelled/)
    secondClient.close()
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('vm client uses bounded, non-sensitive errors and optional streams can be absent', async () => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  try {
    const connecting = createVmClient('http://127.0.0.1:7777/token/')
    const socket = FakeWebSocket.instances[0]
    socket.open()
    const client = await connecting
    const optional = client.listen('Extension', () => {}, { optional: true })
    const id = socket.request('streamListen')
    socket.message({ jsonrpc: '2.0', id, error: { message: 'failed at ws://127.0.0.1:7777/token/' } })
    const remove = await optional
    remove()
    const bad = client.call('bad')
    const badId = socket.request('bad')
    socket.message({ jsonrpc: '2.0', id: badId, error: { message: 'bad ws://127.0.0.1:7777/token/' } })
    await assert.rejects(bad, /redacted/)
    client.close()
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('a realistic selection exchange speaks JSON-RPC 2.0 and keeps stream accounting exact', async () => {
  const { client, socket } = await openClient()
  try {
    const debug: VmEvent[] = []
    const tool: VmEvent[] = []
    const stops = [
      await subscribe(client, socket, 'Debug', (event) => debug.push(event)),
      await subscribe(client, socket, 'ToolEvent', (event) => tool.push(event)),
      await subscribe(client, socket, 'Isolate', () => {})
    ]
    // Every frame the client sends is a JSON-RPC 2.0 request with a numeric id.
    for (const raw of socket.sent) {
      const frame = JSON.parse(raw) as { jsonrpc?: string; id?: number }
      assert.equal(frame.jsonrpc, '2.0')
      assert.equal(typeof frame.id, 'number')
    }
    assert.deepEqual(socket.sent.slice(0, 3).map((raw) => (JSON.parse(raw) as { method: string }).method), ['streamListen', 'streamListen', 'streamListen'])

    // A realistic _getParentChain payload passes through untouched: unwrapping is the adapter's job.
    const chain = client.call('ext.flutter.inspector.getParentChain', { isolateId: 'isolates/123', arg: 'button', objectGroup: 'g1' })
    socket.message({ jsonrpc: '2.0', id: socket.request('ext.flutter.inspector.getParentChain'), result: { result: [
      { node: { type: '_DiagnosticsNode', description: 'LoginScreen', valueId: 'root' }, children: [], childIndex: 0 },
      { node: { type: '_DiagnosticsNode', description: 'Column', valueId: 'column' }, children: [
        { description: 'Text', valueId: 'sibling' }
      ], childIndex: 1 }
    ] } })
    const chainResult = (await chain) as { result: Array<Record<string, unknown>> }
    assert.equal(chainResult.result.length, 2)
    assert.deepEqual(chainResult.result[0].node, { type: '_DiagnosticsNode', description: 'LoginScreen', valueId: 'root' })

    // Real envelopes keep decoding while Inspector RPCs are in flight.
    socket.notify('Debug', { type: 'Event', kind: 'Inspect', timestamp: 12, inspectObject: 'button', isolate: { id: 'isolates/123' } })
    socket.notify('ToolEvent', { type: 'Event', kind: 'Extension', extensionKind: 'navigate', extensionData: { source: 'flutter.inspector', fileUri: 'file:///workspace/lib/main.dart', line: 42, column: 12 }, isolate: { id: 'isolates/123' } })
    assert.equal(debug.length, 1)
    assert.equal((debug[0].eventData as { inspectObject?: string }).inspectObject, 'button')
    assert.equal(tool[0].eventKind, 'navigate')
    assert.equal((tool[0].eventData as { fileUri?: string }).fileUri, 'file:///workspace/lib/main.dart')

    // Detaching every handler cancels each subscribed stream exactly once.
    for (const stop of stops) stop()
    assert.deepEqual(socket.requests('streamCancel').map((frame) => frame.params?.streamId), ['Debug', 'ToolEvent', 'Isolate'])
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test('vmWsUrl refuses non-loopback service addresses', () => {
  assert.equal(vmWsUrl('http://example.test:1234/token/'), null)
  assert.equal(vmWsUrl('http://127.0.0.1:1234/token/'), 'ws://127.0.0.1:1234/token/ws')
})
