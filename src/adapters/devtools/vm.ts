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

export type VmClient = {
  call: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  close: () => void
}

type PendingEntry = { resolve: (value: unknown) => void; reject: (error: Error) => void }

// One short connection per call: nothing to keep alive and nothing to clean up after a hot restart.
export function createVmClient(uri: string): Promise<VmClient> {
  const url = vmWsUrl(uri)
  if (!url) return Promise.reject(new Error('No VM service. Run the app first.'))
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    let next = 1
    const pending = new Map<number, PendingEntry>()
    socket.addEventListener('error', () => reject(new Error('Could not connect to the VM service.')))
    // A call in flight when the socket drops would otherwise wait for the panel's timeout.
    socket.addEventListener('close', () => {
      for (const { reject: fail } of pending.values()) fail(new Error('VM service connection closed'))
      pending.clear()
    })
    socket.addEventListener('message', (event) => {
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String((event as MessageEvent).data)) as Record<string, unknown>
      } catch {
        return
      }
      const entry = pending.get(message.id as number)
      if (!entry) return
      pending.delete(message.id as number)
      const error = message.error as Record<string, unknown> | undefined
      if (error) entry.reject(new Error((error.message as string | undefined) ?? 'VM service error'))
      else entry.resolve(message.result)
    })
    socket.addEventListener('open', () =>
      resolve({
        call: (method: string, params: Record<string, unknown> = {}) =>
          new Promise<unknown>((ok, fail) => {
            const id = next++
            pending.set(id, { resolve: ok, reject: fail })
            socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
          }),
        close: () => socket.close()
      })
    )
  })
}

// The isolate that registered the extension (the UI isolate of a Flutter app).
async function isolateFor(client: VmClient, method: string): Promise<string> {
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
