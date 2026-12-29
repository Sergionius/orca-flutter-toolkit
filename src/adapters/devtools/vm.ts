// Flutter service extensions over the Dart VM service, for the toggles `flutter run` has no key for.
// Same extensions and values as Dart-Code (extension/flutter/vm_service_extensions.ts, shared/enums.ts).

import { TOGGLES, extractValue, nextValue, type ToggleSpec, type ToggleValue } from '../../domain/devtools/toggles.ts'
export { TOGGLES, type ToggleSpec, type ToggleValue, extractValue, nextValue } from '../../domain/devtools/toggles.ts'

// The VM service uri `flutter run` prints is http://127.0.0.1:PORT/TOKEN=/ ; the socket is the same path + ws.
// The uri is read from the terminal, where the app's own output also lands, so only this machine is accepted.
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function vmWsUrl(uri: string): string | null {
  try {
    const url = new URL(uri)
    if (!LOOPBACK.has(url.hostname)) return null
    if (url.protocol === 'http:') url.protocol = 'ws:'
    else if (url.protocol === 'https:') url.protocol = 'wss:'
    else if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null
    if (!url.pathname.endsWith('/ws')) url.pathname = `${url.pathname.replace(/\/$/, '')}/ws`
    url.search = ''
    return url.toString()
  } catch {
    return null
  }
}

export const VM_STREAMS = ['Debug', 'ToolEvent', 'Isolate', 'Extension'] as const
export type VmStream = typeof VM_STREAMS[number]

export type VmEvent = {
  streamId: string
  eventKind: string
  eventData: unknown
}

export type VmCallOptions = {
  signal?: AbortSignal
  timeout?: number
}

// A wedged VM service must not leave the picker connecting forever.
export const VM_CONNECT_TIMEOUT = 10_000

export type VmListenOptions = {
  optional?: boolean
}

export type VmClient = {
  call: (method: string, params?: Record<string, unknown>, options?: VmCallOptions) => Promise<unknown>
  listen: (streamId: string, handler: (event: VmEvent) => void, options?: VmListenOptions) => Promise<() => void>
  onClose?: (handler: () => void) => () => void
  close: () => void
}

type PendingEntry = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout>; abort?: () => void }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The Dart VM Service wraps notifications in `params.event` (`{ type, kind, isolate, ... }`); Flutter
// posts tool events as protocol Extension events carrying `extensionKind` and `extensionData`. The
// flat legacy shape (`params.eventKind` / `params.eventData`) stays as a fallback, but it never masks
// an incomplete real event, and empty kinds without data are not dispatched at all.
const decodeStreamNotify = (params: unknown): VmEvent | null => {
  if (!isRecord(params)) return null
  const streamId = typeof params.streamId === 'string' ? params.streamId : ''
  if (!streamId) return null
  const event = params.event
  if (isRecord(event)) {
    const kind = typeof event.kind === 'string' ? event.kind : ''
    const extensionKind = typeof event.extensionKind === 'string' ? event.extensionKind : ''
    if (kind === 'Extension' || extensionKind) {
      if (!extensionKind) return null
      const extensionData = event.extensionData
      const isolate = isRecord(event.isolate) ? event.isolate : null
      return {
        streamId,
        eventKind: extensionKind,
        eventData: isRecord(extensionData) ? (isolate ? { ...extensionData, isolate } : { ...extensionData }) : extensionData
      }
    }
    if (!kind) return null
    return { streamId, eventKind: kind, eventData: event }
  }
  const eventKind = typeof params.eventKind === 'string' ? params.eventKind : ''
  if (!eventKind || params.eventData === undefined) return null
  return { streamId, eventKind, eventData: params.eventData }
}

const vmError = (message: unknown, fallback: string): Error => {
  const text = typeof message === 'string' && message ? message : fallback
  // VM errors can echo request parameters. Never let a service URI or its token reach the panel.
  const safe = text.replace(/\b(?:https?|wss?):\/\/\S+/gi, '[redacted]').slice(0, 300)
  return new Error(safe)
}

// One connection can serve commands and VM Service notifications for the whole selection mode.
export function createVmClient(uri: string, options: { connectTimeout?: number } = {}): Promise<VmClient> {
  const url = vmWsUrl(uri)
  if (!url) return Promise.reject(new Error('No VM service. Run the app first.'))
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    let next = 1
    let settled = false
    let closed = false
    let connectTimer: ReturnType<typeof setTimeout> | undefined
    const pending = new Map<number, PendingEntry>()
    const listeners = new Map<string, Set<(event: VmEvent) => void>>()
    const listening = new Set<string>()
    const closeListeners = new Set<() => void>()

    const failPending = (error: Error) => {
      for (const entry of pending.values()) {
        if (entry.timer) clearTimeout(entry.timer)
        entry.abort?.()
        entry.reject(error)
      }
      pending.clear()
    }
    // Remote close, socket errors, the bounded connect wait and the explicit client.close() all end
    // the connection through this one idempotent shutdown: the connect promise settles once, pending
    // RPCs fail with a controlled error, and onClose handlers fire exactly once with no timers,
    // subscriptions or handlers left behind on either side of the socket.
    const shutdown = (error: Error) => {
      if (connectTimer !== undefined) { clearTimeout(connectTimer); connectTimer = undefined }
      if (!settled) { settled = true; reject(error) }
      if (closed) return
      closed = true
      failPending(error)
      listeners.clear()
      listening.clear()
      for (const listener of closeListeners) { try { listener() } catch {} }
      closeListeners.clear()
      try { socket.close() } catch { /* already gone */ }
    }

    socket.addEventListener('error', () => shutdown(new Error(settled ? 'VM service connection closed' : 'Could not connect to the VM service.')))
    socket.addEventListener('close', () => {
      shutdown(settled ? new Error('VM service connection closed') : new Error('Could not connect to the VM service.'))
    })
    socket.addEventListener('message', (event) => {
      let message: Record<string, unknown>
      try { message = JSON.parse(String((event as MessageEvent).data)) as Record<string, unknown> } catch { return }
      if (message.method === 'streamNotify') {
        const event = decodeStreamNotify(message.params)
        if (event) {
          for (const handler of listeners.get(event.streamId) ?? []) {
            try { handler(event) } catch { /* listener failures do not break the socket */ }
          }
        }
        return
      }
      if (typeof message.id !== 'number') return
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      if (entry.timer) clearTimeout(entry.timer)
      entry.abort?.()
      const error = message.error as Record<string, unknown> | undefined
      if (error) entry.reject(vmError(error.message, 'VM service error'))
      else entry.resolve(message.result)
    })

    // The bounded connect wait: a silent VM service cannot keep the picker in `connecting` forever.
    connectTimer = setTimeout(() => shutdown(new Error('Could not connect to the VM service.')), options.connectTimeout ?? VM_CONNECT_TIMEOUT)
    connectTimer.unref?.()

    socket.addEventListener('open', () => {
      if (settled || closed) return
      settled = true
      if (connectTimer !== undefined) { clearTimeout(connectTimer); connectTimer = undefined }
      const call = (method: string, params: Record<string, unknown> = {}, options: VmCallOptions = {}) =>
        new Promise<unknown>((ok, fail) => {
          if (closed || socket.readyState !== WebSocket.OPEN) { fail(new Error('VM service connection closed')); return }
          const id = next++
          const entry: PendingEntry = { resolve: ok, reject: fail }
          const finish = (error: Error) => {
            if (!pending.delete(id)) return
            if (entry.timer) clearTimeout(entry.timer)
            entry.abort?.()
            fail(error)
          }
          if (options.timeout !== undefined) entry.timer = setTimeout(() => finish(new Error('VM service request timed out')), options.timeout)
          if (options.signal) {
            const abort = () => finish(new Error('VM service request cancelled'))
            if (options.signal.aborted) { abort(); return }
            options.signal.addEventListener('abort', abort, { once: true })
            entry.abort = () => options.signal?.removeEventListener('abort', abort)
          }
          pending.set(id, entry)
          try { socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })) } catch (error) { finish(vmError((error as Error).message, 'Could not send VM service request')) }
        })
      const listen = async (streamId: string, handler: (event: VmEvent) => void, options: VmListenOptions = {}) => {
        let handlers = listeners.get(streamId)
        if (!handlers) { handlers = new Set(); listeners.set(streamId, handlers) }
        handlers.add(handler)
        if (!listening.has(streamId)) {
          try {
            await call('streamListen', { streamId })
            listening.add(streamId)
          } catch (error) {
            handlers.delete(handler)
            if (!handlers.size) listeners.delete(streamId)
            if (options.optional) return () => {}
            throw error
          }
        }
        let active = true
        return () => {
          if (!active) return
          active = false
          const current = listeners.get(streamId)
          current?.delete(handler)
          if (!current?.size) {
            listeners.delete(streamId)
            if (listening.delete(streamId)) void call('streamCancel', { streamId }).catch(() => {})
          }
        }
      }
      resolve({
        call,
        listen,
        onClose: (handler) => { closeListeners.add(handler); return () => closeListeners.delete(handler) },
        close: () => shutdown(new Error('VM service connection closed'))
      })
    })
  })
}

// The isolate that registered the extension (the UI isolate of a Flutter app).
export async function isolateFor(client: VmClient, method: string): Promise<string> {
  const vm = (await client.call('getVM')) as { isolates?: Array<{ id: string }> } | undefined
  for (const { id } of vm?.isolates ?? []) {
    const isolate = (await client.call('getIsolate', { isolateId: id })) as { extensionRPCs?: string[] } | undefined
    if (isolate?.extensionRPCs?.includes(method)) return id
  }
  throw new Error(`${method} is not available in this app (is it running in debug or profile mode?)`)
}

export async function callExtension(
  uri: string,
  method: string,
  params: Record<string, unknown> = {}
): Promise<unknown> {
  const client = await createVmClient(uri)
  try {
    return await client.call(method, { isolateId: await isolateFor(client, method), ...params })
  } finally {
    client.close()
  }
}

// Reads the current value, then sends the other one. Returns what was set.
export async function toggle(uri: string, name: string): Promise<ToggleValue> {
  const spec = TOGGLES[name]
  if (!spec) throw new Error(`Unknown toggle: ${name}`)
  const current = extractValue((await callExtension(uri, spec.method) as Record<string, unknown> | undefined)?.[spec.key])
  const value = nextValue(spec, current)
  await callExtension(uri, spec.method, { [spec.key]: value })
  return value
}

// Dart-Code flutter.cancelInspectWidget: turns the widget selection mode off.
export const cancelInspect = (uri: string): Promise<unknown> =>
  callExtension(uri, 'ext.flutter.inspector.show', { enabled: false })
