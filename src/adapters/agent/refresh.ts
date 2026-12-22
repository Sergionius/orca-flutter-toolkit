import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, watch, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { agentCommand } from './server.ts'
import type { ManagedRun } from '../../application/run/ports.ts'

export type RefreshRun = Pick<ManagedRun, 'root' | 'done' | 'mode' | 'closed'> & { started: boolean }
type WatchImpl = typeof watch

export function refreshMode(root: string, files: string[]): 'reload' | 'restart' | null {
  let mode: 'reload' | 'restart' | null = null
  for (const file of files) {
    const path = requireRelative(root, file)
    if (path === '..' || path.startsWith('../')) throw new Error('Changed file is outside the Flutter project.')
    if (/^(pubspec\.(yaml|lock)|assets\/|config\/|lib\/l10n\/.*\.arb$)/.test(path)) mode = 'restart'
    if (!/^lib\/.*\.dart$/.test(path)) continue
    if (/(^|\/)(main(?:_\w+)?|bootstrap|di|inject(?:ion)?|routes?|router|app_config|firebase_options|models?|generated|l10n)([./]|$)|(?:_model|\.g|\.freezed)\.dart$/i.test(path)) mode = 'restart'
    mode ??= 'reload'
  }
  return mode
}

function requireRelative(root: string, file: string): string {
  return relative(root, resolve(root, file)).split(sep).join('/')
}

export function watchRefreshRequests(run: RefreshRun & ManagedRun, report: (error: unknown) => void, watchImpl: WatchImpl = watch): () => void {
  const root = realpathSync(run.root)
  const tool = join(root, '.dart_tool'); const dir = join(tool, 'pi_flutter_refresh'); const replies = join(dir, 'responses'); const signal = join(dir, 'request.json'); const since = Date.now()
  for (const path of [tool, dir, replies]) { if (!existsSync(path)) mkdirSync(path, { mode: 0o700 }); if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error('Unsafe Flutter refresh directory') }
  let closed = false; const handled = new Set<string>()
  async function receive() {
    if (closed || run.done || !existsSync(signal)) return
    if (realpathSync(replies) !== replies) throw new Error('Flutter refresh directory changed')
    const stat = lstatSync(signal); if (!stat.isFile() || stat.size > 8192) return
    const data = JSON.parse(readFileSync(signal, 'utf8')); const { requestId, createdAt, mode, cwd, protocolVersion } = data
    if (protocolVersion !== 1 || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) return
    if (!Number.isSafeInteger(createdAt) || createdAt < since || Math.abs(Date.now() - createdAt) > 30000 || handled.has(requestId)) return
    const response = join(replies, `${requestId}.json`); if (existsSync(response)) return; handled.add(requestId)
    if (handled.size > 256) { const oldest = handled.values().next().value; if (oldest) handled.delete(oldest) }
    const reply = (status: string, message: string, performedMode: string | null = null) => { if (realpathSync(replies) !== replies) throw new Error('Flutter refresh directory changed'); try { writeFileSync(response, JSON.stringify({ protocolVersion, requestId, status, message, performedMode }), { flag: 'wx', mode: 0o600 }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error } }
    if (cwd !== root) return reply('workspace_mismatch', 'The running package does not match the request.')
    if (mode !== 'restart' && mode !== 'reload') return reply('invalid_request', 'Expected reload or restart.')
    if (run.mode !== 'debug' || !run.started) return reply('no_debug_session', 'Wait for Flutter debug mode.')
    try { const result = await agentCommand(run, mode) as { message: string; performedMode?: string | null }; reply('ok', result.message, result.performedMode ?? null) } catch (error) { reply('command_failed', error instanceof Error ? error.message : String(error)) }
  }
  const sweep = setInterval(() => void receive().catch(report), 1000); sweep.unref()
  const watcher = watchImpl(dir, (_, file) => { if (!file || file === 'request.json') void receive().catch(report) }); watcher.on('error', report)
  void receive().catch(report)
  const stop = () => { closed = true; clearInterval(sweep); watcher.close() }; run.closed.then(stop); return stop
}
