import assert from 'node:assert/strict'
import test from 'node:test'
import { createVmClient, VM_STREAMS, vmWsUrl } from './vm.ts'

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
  request(method: string) {
    const sent = JSON.parse(this.sent.at(-1)!) as { id: number; method: string }
    assert.equal(sent.method, method)
    return sent.id
  }
}

const originalWebSocket = globalThis.WebSocket

test('vm client keeps RPC replies and stream notifications on one connection', async () => {
  FakeWebSocket.instances = []
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  try {
    const connecting = createVmClient('http://127.0.0.1:1234/TOKEN=/')
    const socket = FakeWebSocket.instances[0]
    socket.open()
    const client = await connecting
    assert.deepEqual(VM_STREAMS, ['Debug', 'ToolEvent', 'Isolate', 'Extension'])

    const events: unknown[] = []
    const listening = client.listen('Debug', (event) => events.push(event))
    const listenId = socket.request('streamListen')
    socket.message({ jsonrpc: '2.0', id: listenId, result: { success: true } })
    const remove = await listening
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Debug', eventKind: 'Inspect', eventData: { isolateId: 'i1' } } })

    const rpc = client.call('getVM')
    const rpcId = socket.request('getVM')
    socket.message({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Unknown', eventKind: 'Ignored', eventData: {} } })
    socket.message({ jsonrpc: '2.0', id: rpcId, result: { isolates: [] } })
    assert.deepEqual(await rpc, { isolates: [] })
    assert.deepEqual(events, [{ streamId: 'Debug', eventKind: 'Inspect', eventData: { isolateId: 'i1' } }])

    remove()
    const cancelId = socket.request('streamCancel')
    socket.message({ jsonrpc: '2.0', id: cancelId, result: {} })
    client.close()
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

test('vmWsUrl refuses non-loopback service addresses', () => {
  assert.equal(vmWsUrl('http://example.test:1234/token/'), null)
  assert.equal(vmWsUrl('http://127.0.0.1:1234/token/'), 'ws://127.0.0.1:1234/token/ws')
})
