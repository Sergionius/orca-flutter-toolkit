import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentCommand } from './agent.ts'
import type { ManagedRun } from './application/run/ports.ts'

export type RefreshRun = Pick<ManagedRun, 'root' | 'done' | 'mode' | 'closed'> & { started: boolean }

type RefreshReply = (status: string, message: string, performedMode?: string | null) => void

type WatchImpl = typeof watch

// Compatible with Flutter Agent Refresh v1. Only the signal directory is watched, not source files.
// `watchImpl` exists for the tests: a stand-in that reports nothing proves the sweep alone answers.
export function watchRefreshRequests(
  run: RefreshRun & ManagedRun,
  report: (error: unknown) => void,
  watchImpl: WatchImpl = watch
): () => void {
  const root = realpathSync(run.root)
  const tool = join(root, '.dart_tool')
  const dir = join(tool, 'pi_flutter_refresh')
  const replies = join(dir, 'responses')
  const signal = join(dir, 'request.json')
  const since = Date.now()
  for (const path of [tool, dir, replies]) {
    if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
    if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error('Unsafe Flutter refresh directory')
  }
  let closed = false
  const handled = new Set<string>()
  async function receive() {
    if (closed || run.done || !existsSync(signal)) return
    if (realpathSync(replies) !== replies) throw new Error('Flutter refresh directory changed')
    const stat = lstatSync(signal)
    if (!stat.isFile() || stat.size > 8192) return
    const data = JSON.parse(readFileSync(signal, 'utf8'))
    const { requestId, createdAt, mode, cwd, protocolVersion } = data
    if (protocolVersion !== 1 || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) return
    if (!Number.isSafeInteger(createdAt) || createdAt < since || Math.abs(Date.now() - createdAt) > 30000) return
    if (handled.has(requestId)) return
    const response = join(replies, `${requestId}.json`)
    if (existsSync(response)) return
    handled.add(requestId)
    if (handled.size > 256) {
      const oldest = handled.values().next().value
      if (oldest !== undefined) handled.delete(oldest)
    }
    const reply: RefreshReply = (status, message, performedMode = null) => {
      if (realpathSync(replies) !== replies) throw new Error('Flutter refresh directory changed')
      try {
        writeFileSync(response, JSON.stringify({ protocolVersion, requestId, status, message, performedMode }), { flag: 'wx', mode: 0o600 })
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    }
    if (cwd !== root) return reply('workspace_mismatch', 'The running package does not match the request.')
    if (mode !== 'restart' && mode !== 'reload') return reply('invalid_request', 'Expected reload or restart.')
    if (run.mode !== 'debug' || !run.started) return reply('no_debug_session', 'Wait for Flutter debug mode.')
    let result: { message: string; performedMode?: string | null }
    try { result = (await agentCommand(run, mode)) as { message: string; performedMode?: string | null } }
    catch (error) { return reply('command_failed', error instanceof Error ? error.message : String(error)) }
    reply('ok', result.message, result.performedMode)
  }
  // fs.watch on macOS (FSEvents) can drop a change that lands while the watcher is still starting, which
  // under load was the first request of a session. The sweep is the safety net: one lstat a second.
  const sweep = setInterval(() => void receive().catch(report), 1000)
  sweep.unref()
  const watcher = watchImpl(dir, { persistent: false }, (_, file) => {
    if (!file || file === 'request.json') void receive().catch(report)
  })
  watcher.on('error', report)
  void receive().catch(report)
  const stop = () => { closed = true; clearInterval(sweep); watcher.close() }
  run.closed.then(stop)
  return stop
}
