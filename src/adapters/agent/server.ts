import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { hideLogLinks } from '../../domain/run/machine-state.ts'
import type { ManagedRun } from '../../application/run/ports.ts'
import type { AgentIntegrationState, AgentRefreshRequest } from '../../contracts/agent.ts'
import type { AgentLogReadRequest, AgentLogReadResponse, RunLogLevel } from '../../contracts/run-logs.ts'
import { collectDiagnostics, diagnosticsSnapshot } from '../../domain/run/observation.ts'
import { agentFeatureEnabled, requireAgentFeature, type AgentFeature } from '../../domain/agent/features.ts'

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

function errorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message === 'Flutter session ended.') return 'session_ended'
  if (message === 'Refresh is unavailable for this session.') return 'refresh_unavailable'
  if (message.startsWith('Unsupported Flutter action.')) return 'unsupported_action'
  if (message.startsWith('Invalid ') || message.startsWith('Unsupported Agent Bridge')) return 'invalid_request'
  if (/^Agent feature "[a-zA-Z]+" is disabled\.$/.test(message)) return 'feature_disabled'
  if (message.startsWith('Screenshot is unavailable') || message.startsWith('Screenshots are unsupported')) return 'unsupported'
  return 'operation_failed'
}

function integer(value: unknown, name: string, minimum = 0): number | undefined {
  if (value == null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw new Error(`Invalid ${name}.`)
  return value
}

function validateRefreshRequest(value: unknown): AgentRefreshRequest {
  if (!isRecord(value) || value.version !== 1 || value.operation !== 'refresh') throw new Error('Unsupported Agent Bridge refresh protocol.')
  if (value.mode !== 'reload' && value.mode !== 'restart') throw new Error('Invalid refresh mode.')
  if (!Array.isArray(value.paths) || value.paths.length > 200 || value.paths.some((path) => typeof path !== 'string' || path.length === 0 || path.length > 512 || path.startsWith('/') || path.split('/').includes('..'))) throw new Error('Invalid refresh paths.')
  if (typeof value.fileVersion !== 'string' || value.fileVersion.length === 0 || value.fileVersion.length > 64 * 1024) throw new Error('Invalid refresh file version.')
  return { version: 1, operation: 'refresh', mode: value.mode, paths: [...value.paths], fileVersion: value.fileVersion }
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

async function requireFeature(run: AgentRun, feature: AgentFeature) {
  const state = await run.agentIntegration?.()
  if (run.done) throw new Error('Flutter session ended.')
  if (!state?.features) throw new Error('Agent settings unavailable.')
  requireAgentFeature(state.features, feature)
  return state.features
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

export async function agentCommand(run: AgentRun, action: string | AgentLogReadRequest | AgentRefreshRequest): Promise<Record<string, unknown>> {
  if (run.done) throw new Error('Flutter session ended.')
  if (typeof action !== 'string') {
    if (isRecord(action) && action.operation === 'refresh') {
      const request = validateRefreshRequest(action)
      if (!run.refresh) throw new Error('Refresh is unavailable for this session.')
      const result = await run.refresh({ mode: request.mode, source: 'cli', version: request.fileVersion, paths: request.paths })
      return { message: result.message, performedMode: result.mode ?? request.mode, ...(result.skipped ? { skipped: true, reason: result.reason, reasonCode: result.reason } : {}) }
    }
    return readLogs(run, validateLogRequest(action))
  }
  if (action === 'status') {
    const integration = await run.agentIntegration?.()
    const automation = integration ?? ({ mode: 'smart', refreshAvailable: false, refreshExpected: false, currentOperation: null, status: 'unavailable', reason: 'Agent refresh is unavailable.', reasonCode: 'no_debug_session' } satisfies Partial<AgentIntegrationState>)
    const diagnostics = integration?.features?.agentErrorDetection ? diagnosticsSnapshot(run) : null
    return {
      state: run.state, device: run.device, mode: run.mode, progress: run.progress, error: run.error, automation,
      // The count is a number; error texts stay behind the diagnostics switch.
      newErrors: diagnostics && agentFeatureEnabled(integration?.features, 'agentErrorDetection') ? diagnostics.count : undefined
    }
  }
  if (action === 'logs') return { logs: run.logs.slice(-60).map(hideLogLinks) }
  if (action === 'errors' || action === 'verify') {
    const features = await requireFeature(run, action === 'verify' ? 'agentAutoVerification' : 'agentErrorDetection')
    const visual = action === 'verify' && features.agentScreenshots ? run.verificationImage?.() : undefined
    if (!features.agentErrorDetection) return { status: 'no_data', errorsHidden: true, errors: [], artifact: visual }
    const collected = collectDiagnostics(run)
    if (action === 'verify' && collected.since === 'run') return { historyId: run.history.id, status: 'waiting', since: 'run', reason: 'No refresh was confirmed in this Run yet.', errors: [] }
    const confirmation = run.lastRefresh?.()
    const base = { historyId: run.history.id, since: collected.since, operation: collected.operation, operationId: confirmation?.historyId === run.history.id ? confirmation.operationId : undefined, observed: collected.observed, artifact: visual }
    if (collected.observed === 0) return { ...base, status: 'no_data', errors: [] }
    return {
      ...base,
      status: collected.items.length ? 'errors' : action === 'verify' ? 'observed' : 'clean',
      errors: collected.items
    }
  }
  if (action === 'screenshot') {
    await requireFeature(run, 'agentScreenshots')
    if (!run.captureScreenshot) throw new Error('Screenshots are unsupported for this Run.')
    const artifact = await run.captureScreenshot()
    await requireFeature(run, 'agentScreenshots')
    return { artifact, note: 'Read the PNG file before the Run ends; it is deleted with the Run.' }
  }
  if (action === 'network') {
    await requireFeature(run, 'agentNetworkInspector')
    if (!run.networkInspector) return { status: 'unsupported', reason: 'Network Inspector needs a Debug Run with a VM Service session.', records: [] }
    const result = await run.networkInspector()
    await requireFeature(run, 'agentNetworkInspector')
    return result
  }
  if (action !== 'reload' && action !== 'restart') throw new Error('Unsupported Flutter action.')
  const result = run.refresh
    ? await run.refresh({ mode: action, source: 'cli' })
    : { message: await run.restart(action === 'restart', 'manual'), mode: action as 'reload' | 'restart' }
  return { message: result.message, performedMode: result.mode ?? action, ...(result.skipped ? { skipped: true, reason: result.reason, reasonCode: result.reason } : {}) }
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
      let action: string | AgentLogReadRequest | AgentRefreshRequest
      try {
        const line = input.trim()
        if (line.startsWith('{')) {
          const parsed = JSON.parse(line) as unknown
          action = isRecord(parsed) && parsed.operation === 'refresh' ? validateRefreshRequest(parsed) : validateLogRequest(parsed)
        } else action = line
      } catch (error) {
        send({ ok: false, code: errorCode(error), error: error instanceof Error ? error.message : 'Invalid Agent Bridge request.' })
        return
      }
      agentCommand(run, action).then((value) => send({ ok: true, ...value }), (error: Error) => send({ ok: false, code: errorCode(error), error: error.message }))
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
