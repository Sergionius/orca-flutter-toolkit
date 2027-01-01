import { createVmClient, type VmClient } from './vm.ts'
import { MAX_NETWORK_RECORDS, sanitizeNetworkRequest, contentTypeOf, type NetworkProfileRequest } from '../../domain/devtools/network.ts'

const profile = 'ext.dart.io.getHttpProfile'
const toggle = 'ext.dart.io.httpEnableTimelineLogging'
const unsupported = { status: 'unsupported', records: [], reason: 'No Dart HTTP profile available. Use a debug or profile Run with dart:io.' }

// One short on-demand capture window per Run. Never clear another DevTools client's history.
export function createNetworkInspector(uri: () => string | undefined, allowed: () => Promise<boolean>, connect = createVmClient) {
  let connection: { client: VmClient; isolateId: string; uri: string; owned: boolean; since?: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false, busy = false, expires = 0
  async function stop() {
    clearTimeout(timer)
    const old = connection
    connection = undefined
    if (!old) return
    try {
      if (old.owned) await old.client.call(toggle, { isolateId: old.isolateId, enabled: 'false' }, { timeout: 1500 })
    } catch { /* isolate closed */ } finally { old.client.close() }
  }
  async function guard() {
    if (!connection) return
    if (disposed || connection.uri !== uri() || Date.now() >= expires || !await allowed().catch(() => false)) { await stop(); return }
    if (connection) { clearTimeout(timer); timer = setTimeout(() => void guard(), 1000); timer.unref?.() }
  }
  async function read() {
    const address = uri()
    if (!address || disposed || !await allowed()) { await stop(); return unsupported }
    if (busy) return { status: 'busy', records: [] }
    busy = true
    try {
      if (connection && connection.uri !== address) await stop()
      if (!connection) {
        const client = await connect(address)
        try {
          const vm = await client.call('getVM', {}, {timeout: 3000}) as {isolates?: {id: string}[]}
          for (const {id: isolateId} of vm.isolates?.slice(0, 8) ?? []) {
            const info = await client.call('getIsolate', {isolateId}, {timeout: 2000}) as {extensionRPCs?: string[]}
            if (!info.extensionRPCs?.includes(profile)) continue
            const state = await client.call(toggle, {isolateId}, {timeout: 2000}) as {enabled?: boolean}
            if (disposed || address !== uri() || !await allowed()) return unsupported
            if (state.enabled === false) await client.call(toggle, {isolateId, enabled: 'true'}, {timeout: 2000})
            connection = {client, isolateId, uri: address, owned: state.enabled === false}
            if (disposed || address !== uri() || !await allowed()) { await stop(); return unsupported }
            break
          }
        } finally { if (!connection) client.close() }
      }
      const current = connection
      if (!current) return unsupported
      expires = Date.now() + 30_000
      clearTimeout(timer)
      void guard()
      const {client, isolateId, since} = current
      const result = await client.call(profile, {isolateId, ...(since ? {updatedSince: String(since)} : {})}, {timeout: 4000}) as {timestamp?: number; requests?: NetworkProfileRequest[]}
      const entries = result.requests?.slice(-MAX_NETWORK_RECORDS) ?? []
      const records = []
      let remaining = 5
      for (const entry of entries.reverse()) {
        if (connection !== current || disposed) return unsupported
        const response = entry.response as {headers?: unknown; contentLength?: number} | undefined
        let body: unknown
        if (remaining > 0 && entry.id != null && contentTypeOf(response?.headers)?.includes('json') && (response?.contentLength ?? -1) >= 0 && response!.contentLength! <= 512 * 1024) {
          remaining--
          const detail = await client.call('ext.dart.io.getHttpProfileRequest', {isolateId, id: String(entry.id)}, {timeout: 2000}).catch(() => null) as {responseBody?: unknown} | null
          if (Array.isArray(detail?.responseBody) && detail.responseBody.length <= 512 * 1024) body = detail.responseBody
        }
        records.push(sanitizeNetworkRequest(entry, body))
      }
      if (connection !== current || disposed || address !== uri() || !await allowed()) { await stop(); return unsupported }
      current.since = result.timestamp
      return { status: records.length ? 'observed' : 'no_data', records, note: 'Reproduce the request and call network again within 30 seconds. Only dart:io profile data is visible.' }
    } catch { await stop(); return unsupported } finally { busy = false }
  }
  return { read, stop, dispose() { disposed = true; return stop() } }
}
