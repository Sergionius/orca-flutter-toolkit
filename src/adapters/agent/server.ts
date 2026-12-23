import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { hideLogLinks } from '../../domain/run/machine-state.ts'
import type { ManagedRun } from '../../application/run/ports.ts'
import type { AgentLogReadRequest, AgentLogReadResponse, RunLogLevel } from '../../contracts/run-logs.ts'

export type AgentRun = ManagedRun
const LEGACY_COMMAND_LIMIT = 32
const STRUCTURED_REQUEST_LIMIT = 4 * 1024
const MAX_LOG_PAGE = 100
const LEVELS: readonly RunLogLevel[] = ['info', 'warning', 'error']

export function projectRoot(cwd: string): string {
  let dir = realpathSync(cwd)
  while (!existsSync(join(dir, 'pubspec.yaml'))) {
    if (dirname(dir) === dir) throw new Error('Run inside a Flutter package or supply --project <directory>.')
    dir = dirname(dir)
  }
  return dir
}

function endpoint(root: string, home: string, create: boolean): string {
  const dir = join(home, '.flutter-toolkit')
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== (process.getuid?.() ?? -1) || (stat.mode & 0o077)) throw new Error('The ~/.flutter-toolkit directory must be private (mode 0700) and owned by you.')
  const path = join(dir, `${createHash('sha256').update(realpathSync(root)).digest('hex').slice(0, 32)}.sock`)
  if (Buffer.byteLength(path) > 102) throw new Error('Home directory path too long for Flutter Toolkit socket.')
  return path
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function integer(value: unknown, name: string, minimum = 0): number | undefined {
  if (value == null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw new Error(`Invalid ${name}.`)
  return value
}

function validateLogRequest(value: unknown): AgentLogReadRequest {
  if (!isRecord(value) || value.version !== 1 || value.operation !== 'read_logs') throw new Error('Unsupported Agent Bridge log protocol.')
  const level = value.level
  if (level != null && !LEVELS.includes(level as RunLogLevel)) throw new Error('Invalid log level.')
  const text = value.text
  if (text != null && (typeof text !== 'string' || text.length > 512)) throw new Error('Invalid log text filter.')
  const limit = integer(value.limit, 'log limit', 1) ?? 60
  if (limit > MAX_LOG_PAGE) throw new Error(`Log limit must be between 1 and ${MAX_LOG_PAGE}.`)
  return {
    version: 1,
    operation: 'read_logs',
    limit,
    cursor: integer(value.cursor, 'log cursor'),
    untilId: integer(value.untilId, 'log snapshot boundary'),
    level: level as RunLogLevel | undefined,
    since: integer(value.since, 'log start time'),
    until: integer(value.until, 'log end time'),
    text: text as string | undefined
  }
}

function readLogs(run: AgentRun, request: AgentLogReadRequest): AgentLogReadResponse {
  const bounds = run.history.bounds()
  const snapshotLastId = request.untilId ?? bounds.lastId
  if (snapshotLastId != null && (bounds.lastId != null && snapshotLastId > bounds.lastId)) throw new Error('Invalid log snapshot boundary.')
  const start = request.cursor ?? 0
  const records = run.history.records
  const result = []
  let cursor = start
  let hasMore = false
  const latestOnly = request.cursor == null
  for (const record of records) {
    if (record.id <= start) continue
    if (snapshotLastId != null && record.id > snapshotLastId) break
    cursor = record.id
    const message = hideLogLinks(record.message)
    const matches = (!request.level || record.level === request.level) &&
      (request.since == null || record.timestamp >= request.since) &&
      (request.until == null || record.timestamp <= request.until) &&
      (!request.text || message.toLocaleLowerCase().includes(request.text.toLocaleLowerCase()))
    if (matches) {
      if (latestOnly) {
        result.push({ ...record, message })
        if (result.length > (request.limit ?? 60)) result.shift()
      } else {
        if (result.length >= (request.limit ?? 60)) { hasMore = true; break }
        result.push({ ...record, message })
      }
    }
  }
  if (latestOnly) cursor = snapshotLastId ?? cursor
  return { historyId: run.history.id, ...bounds, cursor, snapshotLastId, records: result, hasMore }
}

export async function agentCommand(run: AgentRun, action: string | AgentLogReadRequest): Promise<Record<string, unknown>> {
  if (run.done) throw new Error('Flutter session ended.')
  if (typeof action !== 'string') return readLogs(run, validateLogRequest(action))
  if (action === 'status') return { state: run.state, device: run.device, mode: run.mode, progress: run.progress, error: run.error }
  if (action === 'logs') return { logs: run.logs.slice(-60).map(hideLogLinks) }
  if (action !== 'reload' && action !== 'restart') throw new Error('Unsupported Flutter action.')
  const result = run.refresh
    ? await run.refresh({ mode: action, source: 'cli' })
    : { message: await run.restart(action === 'restart', 'manual'), mode: action as 'reload' | 'restart' }
  return { message: result.message, performedMode: result.mode ?? action, ...(result.skipped ? { skipped: true, reason: result.reason } : {}) }
}

export async function serveAgent(run: AgentRun, home: string = homedir()): Promise<(() => void) | undefined> {
  if (process.platform === 'win32') throw new Error('Local agent sockets require macOS or Linux.')
  const path = endpoint(run.root, home, true)
  if (existsSync(path)) {
    const stat = lstatSync(path)
    if (!stat.isSocket()) throw new Error('Invalid Flutter Toolkit socket path.')
    await new Promise<void>((ok, fail) => {
      const probe = createConnection(path, () => { probe.destroy(); fail(new Error('Another worker owns the Flutter agent socket.')) })
      probe.on('error', (error: NodeJS.ErrnoException) => {
        try {
          if (error.code === 'ECONNREFUSED' && lstatSync(path).ino === stat.ino) unlinkSync(path)
          else if (error.code !== 'ENOENT') return fail(error)
          ok()
        } catch (nested) { fail(nested as Error) }
      })
    })
  }
  if (run.done) return
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.setTimeout(3000, () => socket.destroy())
    let input = ''
    const read = (chunk: string | Buffer) => {
      input += chunk
      const structured = input.trimStart().startsWith('{')
      const limit = structured ? STRUCTURED_REQUEST_LIMIT : LEGACY_COMMAND_LIMIT
      if (Buffer.byteLength(input) > limit) return socket.destroy()
      if (!input.includes('\n')) return
      socket.off('data', read)
      socket.setTimeout(95000)
      const send = (payload: Record<string, unknown>) => socket.end(JSON.stringify(payload) + '\n')
      let action: string | AgentLogReadRequest
      try {
        const line = input.trim()
        action = line.startsWith('{') ? validateLogRequest(JSON.parse(line)) : line
      } catch (error) {
        send({ ok: false, error: error instanceof Error ? error.message : 'Invalid Agent Bridge request.' })
        return
      }
      agentCommand(run, action).then((value) => send({ ok: true, ...value }), (error: Error) => send({ ok: false, error: error.message }))
    }
    socket.on('data', read)
  })
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(path, ok) })
  const close = () => server.close()
  run.closed.then(close)
  server.unref()
  chmodSync(path, 0o600)
  return close
}
