// Dart Tooling Daemon (DTD) and DevTools server, as Dart-Code uses them (shared/services/tooling_daemon.ts,
// extension/sdk/dev_tools/manager.ts). The editor sidebar and the property editor of DevTools are pages that talk to
// the `Editor` service an IDE registers in DTD. This file is that IDE side, minus the VS Code parts.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { StartCancellation } from '../../application/devtools/ports.ts'

const EVENT_KINDS = [
  'activeLocationChanged',
  'deviceAdded',
  'deviceRemoved',
  'deviceChanged',
  'deviceSelected',
  'debugSessionStarted',
  'debugSessionChanged',
  'debugSessionStopped'
]
export const EDITOR_STREAM = 'Editor'

type AnyRecord = Record<string, unknown>

export type DtdDetails = { uri: string; secret: string }
export type DevToolsServer = { host: string; port: number }

// `dart tooling-daemon --machine` prints {"tooling_daemon_details":{"uri":"ws://...","trusted_client_secret":"..."}}.
export function parseDtdLine(line: string): DtdDetails | null {
  try {
    const details = (JSON.parse(line) as AnyRecord | null)?.tooling_daemon_details as AnyRecord | undefined
    if (typeof details?.uri === 'string' && typeof details?.trusted_client_secret === 'string') {
      return { uri: details.uri, secret: details.trusted_client_secret }
    }
  } catch {
    // not json
  }
  return null
}

// `dart devtools --machine` prints {"event":"server.started","params":{"host":"127.0.0.1","port":9101}}.
export function parseDevToolsLine(line: string): DevToolsServer | null {
  try {
    const message = JSON.parse(line) as AnyRecord | null
    const params = message?.params as AnyRecord | undefined
    // The host ends up in a shell command (widget preview), so it has to look like an address.
    if (message?.event === 'server.started' && Number.isInteger(params?.port) && /^[A-Za-z0-9.:[\]-]+$/.test(String(params?.host))) {
      return { host: String(params?.host), port: params?.port as number }
    }
  } catch {
    // not json
  }
  return null
}

// Kills a process and everything it started. Orca can stop the worker without running exit handlers, so callers
// also record pids and call killStale on the next start.
export function killTree(pid: unknown): void {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1) return
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-pid, 'SIGTERM')
  } catch {
    // already gone
  }
}

// Image name of a Windows pid ("cmd.exe"), or '' when no such process runs.
function windowsImageName(pid: number): string {
  const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  return /^"([^"]+)"/.exec(out.trim())?.[1] ?? ''
}

// Only kills a recorded pid that still runs one of our tools (the pid may have been reused since).
// shortcut: on Windows the recorded pid is the shell (cmd.exe), so a reused pid that is another cmd.exe would still
// match; Windows has no cheap command-line check, revisit if it ever bites.
export function killStale(pids: unknown): void {
  for (const pid of (Array.isArray(pids) ? pids : []) as unknown[]) {
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1) continue
    try {
      const ours =
        process.platform === 'win32'
          ? /^(cmd|dart|dartvm|dartaotruntime|fvm|flutter|adb|xcrun)\.(exe|bat)$/i.test(windowsImageName(pid))
          : /tooling-daemon|devtools|widget-preview|logcat|log stream/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }))
      if (ours) killTree(pid)
    } catch {
      // not running
    }
  }
}

export type SpawnedUntil<T> = { child: ChildProcessWithoutNullStreams; found: Promise<T> }

// Runs a command line (built from constants and validated uris) and resolves with the first line `pick` accepts.
function spawnUntil<T>(
  command: string,
  cwd: string,
  pick: (line: string) => T | null,
  timeoutMs = 30_000,
  cancellation?: StartCancellation
): SpawnedUntil<T> {
  // Own process group (POSIX), so killTree reaches `dart` behind the shell and the `fvm` wrapper.
  const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams
  const found = new Promise<T>((resolve, reject) => {
    let buffer = ''
    let settled = false
    let unsubscribe: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout>
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubscribe?.()
      callback()
    }
    timer = setTimeout(() => finish(() => reject(new Error(`Timed out starting: ${command}`))), timeoutMs)
    unsubscribe = cancellation?.onCancel(() => {
      killTree(child.pid)
      finish(() => reject(new Error(`Cancelled starting: ${command}`)))
    })
    child.stdout.on('data', (chunk: string | Buffer) => {
      buffer += chunk
      let at
      while ((at = buffer.indexOf('\n')) >= 0) {
        const value = pick(buffer.slice(0, at).trim())
        buffer = buffer.slice(at + 1)
        if (value !== null) {
          finish(() => resolve(value))
        }
      }
    })
    child.on('exit', (code) => {
      finish(() => reject(new Error(`${command} exited with code ${code}`)))
    })
    child.on('error', (error) => finish(() => reject(error)))
    if (cancellation?.cancelled) {
      killTree(child.pid)
      finish(() => reject(new Error(`Cancelled starting: ${command}`)))
    }
  })
  return { child, found }
}

type PendingEntry = { resolve: (value: unknown) => void; reject: (error: Error) => void }
type HandlerFn = (params: Record<string, unknown>) => unknown

// JSON-RPC 2.0 over a WebSocket. `handlers` answer requests DTD forwards for services we registered.
export type DtdClientPort = {
  readonly open: boolean
  registerService: (service: string, method: string, handler: HandlerFn, capabilities?: unknown) => Promise<void>
  postEvent: (kind: string, data?: AnyRecord) => void
  registerVmService: (uri: string, name: string) => Promise<unknown>
  unregisterVmService: (uri: string) => Promise<unknown>
  setWorkspaceRoots: (roots: string[]) => Promise<unknown>
  close: () => void
}

export class DtdClient implements DtdClientPort {
  #socket: WebSocket | null
  #next = 1
  #pending = new Map<string, PendingEntry>()
  #handlers = new Map<string, HandlerFn>()
  #listeners = new Map<string, Array<(data: unknown) => void>>()
  uri: string
  secret: string

  constructor(uri: string, secret: string) {
    this.#socket = null
    this.uri = uri
    this.secret = secret
  }

  connect(cancellation?: StartCancellation): Promise<this> {
    return new Promise((resolve, reject) => {
      const socket = (this.#socket = new WebSocket(this.uri))
      const unsubscribe = cancellation?.onCancel(() => {
        socket.close()
        reject(new Error(`Cancelled connecting to DTD at ${this.uri}`))
      })
      socket.addEventListener('open', () => { unsubscribe?.(); resolve(this) })
      socket.addEventListener('error', () => { unsubscribe?.(); reject(new Error(`Could not connect to DTD at ${this.uri}`)) })
      socket.addEventListener('message', (event) => void this.#onMessage(String((event as MessageEvent).data)))
      socket.addEventListener('close', () => {
        for (const { reject: fail } of this.#pending.values()) fail(new Error('DTD connection closed'))
        this.#pending.clear()
      })
    })
  }

  get open(): boolean {
    return this.#socket?.readyState === WebSocket.OPEN
  }

  #send(message: AnyRecord): void {
    if (!this.open || !this.#socket) throw new Error('DTD connection is not open')
    this.#socket.send(JSON.stringify({ jsonrpc: '2.0', ...message }))
  }

  async #onMessage(data: string): Promise<void> {
    let json: AnyRecord
    try {
      json = JSON.parse(data) as AnyRecord
    } catch {
      return
    }
    if (json.method === 'streamNotify') {
      const params = (json.params ?? {}) as AnyRecord
      const { streamId, eventKind, eventData } = params as { streamId?: unknown; eventKind?: unknown; eventData?: unknown }
      for (const fn of this.#listeners.get(`${String(streamId)}.${String(eventKind)}`) ?? []) fn(eventData)
    } else if (json.id !== undefined && json.method) {
      const handler = this.#handlers.get(String(json.method))
      if (!handler) return
      try {
        this.#send({ id: json.id, result: await handler((json.params ?? {}) as AnyRecord) })
      } catch (error) {
        const err = error as { code?: unknown; message?: unknown }
        const code = typeof err?.code === 'number' ? err.code : -32000
        try {
          this.#send({ id: json.id, error: { code, message: String(err?.message ?? error) } })
        } catch {
          // the connection dropped while handling
        }
      }
    } else if (json.id !== undefined) {
      const entry = this.#pending.get(String(json.id))
      if (!entry) return
      this.#pending.delete(String(json.id))
      const failure = json.error as AnyRecord | undefined
      if (failure) entry.reject(new Error((failure.message as string | undefined) ?? 'DTD error'))
      else entry.resolve(json.result)
    }
  }

  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = String(this.#next++)
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      try {
        this.#send({ id, method, params })
      } catch (error) {
        this.#pending.delete(id)
        reject(error as Error)
      }
    })
  }

  // Registers `Editor.<method>`; DTD then forwards calls of other clients (DevTools pages) to the handler.
  async registerService(
    service: string,
    method: string,
    handler: HandlerFn,
    capabilities?: unknown
  ): Promise<void> {
    const result = (await this.call('registerService', { service, method, capabilities })) as AnyRecord | undefined
    if (result?.type !== 'Success') throw new Error(`Could not register ${service}.${method}`)
    this.#handlers.set(`${service}.${method}`, handler)
  }

  // Tells DTD which events an Editor client posts (device and debug session changes, active location).
  postEvent(kind: string, data: AnyRecord = {}): void {
    if (!EVENT_KINDS.includes(kind) || !this.open) return
    this.#send({ method: 'postEvent', params: { streamId: EDITOR_STREAM, eventKind: kind, eventData: data } })
  }

  registerVmService(uri: string, name: string): Promise<unknown> {
    return this.call('ConnectedApp.registerVmService', { secret: this.secret, uri, name })
  }

  unregisterVmService(uri: string): Promise<unknown> {
    return this.call('ConnectedApp.unregisterVmService', { secret: this.secret, uri })
  }

  setWorkspaceRoots(roots: string[]): Promise<unknown> {
    return this.call('FileSystem.setIDEWorkspaceRoots', { secret: this.secret, roots })
  }

  close(): void {
    try {
      this.#socket?.close()
    } catch {
      // already closed
    }
  }
}

export type ToolingSession = {
  client: DtdClientPort
  dtd: DtdDetails
  baseUrl: string
  stop: () => void
  pids: Array<number | undefined>
}

type PidCallback = (pid: number | undefined) => void | Promise<void>

export type StartTooling = (input: {
  dart: string
  cwd: string
  registerPid?: PidCallback
  unregisterPid?: PidCallback
  cancellation?: StartCancellation
}) => Promise<ToolingSession>

// Exit handlers cannot await, but their async storage work must still be observed so a
// storage failure never becomes an unhandled rejection.
const notifyPid = (callback: PidCallback | undefined, pid: number | undefined): void => {
  if (!callback) return
  void Promise.resolve(callback(pid)).catch(() => {})
}

// Starts DTD, connects to it and starts the DevTools server that uses it (`--allow-embedding` lets pages be framed).
// `dart` is `dart` or `fvm dart`. Returns what is needed to build page urls, and `stop`.
export async function startTooling({ dart, cwd, registerPid, unregisterPid, cancellation }: Parameters<StartTooling>[0]): Promise<ToolingSession> {
  const dtdProcess = spawnUntil<DtdDetails>(`${dart} tooling-daemon --machine`, cwd, parseDtdLine, 30_000, cancellation)
  const dtdPid = dtdProcess.child.pid
  // Register before awaiting storage so an immediate exit cannot precede the cleanup handler.
  dtdProcess.child.once('exit', () => notifyPid(unregisterPid, dtdPid))
  try {
    await registerPid?.(dtdPid)
  } catch (error) {
    killTree(dtdPid)
    throw error
  }
  if (cancellation?.cancelled) {
    killTree(dtdPid)
    throw new Error('DevTools startup cancelled')
  }
  let devTools: SpawnedUntil<DevToolsServer> | undefined
  let client: DtdClient | undefined
  try {
    const dtd = await dtdProcess.found
    // The uri is printed by Dart itself, but it is connected to and ends up in a shell command, so check it first.
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_=+/-]*$/.test(dtd.uri)) throw new Error(`Unexpected DTD uri: ${dtd.uri}`)
    if (cancellation?.cancelled) throw new Error('DevTools startup cancelled')
    client = await new DtdClient(dtd.uri, dtd.secret).connect(cancellation)
    if (cancellation?.cancelled) { client.close(); throw new Error('DevTools startup cancelled') }
    devTools = spawnUntil<DevToolsServer>(`${dart} devtools --machine --allow-embedding --dtd-uri ${dtd.uri}`, cwd, parseDevToolsLine, 30_000, cancellation)
    const devToolsPid = devTools.child.pid
    // Keep the pid captured per process; do not read the mutable `devTools` slot later.
    devTools.child.once('exit', () => notifyPid(unregisterPid, devToolsPid))
    await registerPid?.(devToolsPid)
    if (cancellation?.cancelled) throw new Error('DevTools startup cancelled')
    const server = await devTools.found
    if (cancellation?.cancelled) { client.close(); throw new Error('DevTools startup cancelled') }
    const connectedClient = client
    const pids = [dtdProcess.child.pid, devTools.child.pid]
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      connectedClient.close()
      pids.forEach((pid) => killTree(pid))
    }
    return { client: connectedClient, dtd, baseUrl: `http://${server.host}:${server.port}/`, stop, pids }
  } catch (error) {
    client?.close()
    killTree(dtdProcess.child.pid)
    killTree(devTools?.child.pid)
    throw error
  }
}

export type PageUrlOptions = { vmServiceUri?: string; dtdUri?: string; embed?: boolean; ide?: boolean }

// A DevTools page url as Dart-Code builds it (manager.ts buildDevToolsUrl): path = page, query = uri and flags.
// `base` is the root of a DevTools server, or the link `flutter run` printed (it may end in /devtools/ behind a token).
export function pageUrl(base: string, page: string, { vmServiceUri, dtdUri, embed = false, ide = false }: PageUrlOptions = {}): string | null {
  if (typeof base !== 'string' || !/^[A-Za-z0-9_-]+$/.test(page)) return null
  let url: URL
  try {
    url = new URL(base)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  url.search = ''
  url.hash = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  url.pathname += page
  if (vmServiceUri) url.searchParams.set('uri', vmServiceUri)
  if (dtdUri) url.searchParams.set('dtdUri', dtdUri)
  // Dart-Code getDefaultQueryParams: `ide` is the legacy name, dashTool and dashIdeName the new ones.
  if (ide) {
    url.searchParams.set('ide', 'VSCode')
    url.searchParams.set('dashTool', 'orca')
    url.searchParams.set('dashIdeName', 'Orca')
  }
  if (embed) {
    url.searchParams.set('embed', 'true')
    url.searchParams.set('embedMode', 'one')
  }
  return url.toString()
}
