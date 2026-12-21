import { deviceLogPlan, logStreamPlan, nativeLogLines } from '../../domain/devices/logs.ts'
import type { LogStreamSnapshot } from '../../contracts/session.ts'
import type { LogsPorts, LogStreamHandle } from './ports.ts'

const STARTING: LogStreamSnapshot = { state: 'starting', source: '', lines: [], dropped: 0, error: '' }

export type LogsService = ReturnType<typeof createLogsService>

export function createLogsService(ports: LogsPorts) {
  const streams = new Map<string, LogStreamHandle | LogStreamSnapshot>()
  const stream = (id: string) => streams.get(id)
  const snapshot = (id: string | null): LogStreamSnapshot | null => {
    const value = id ? stream(id) : undefined
    return value ? ('snapshot' in value ? value.snapshot() : value) : null
  }
  async function deviceLogs(input: { workspaceId?: string; id?: string } = {}) {
    const workspace = await ports.currentWorkspace()
    if (workspace.id !== input.workspaceId) throw new Error('Workspace changed. Try again.')
    const device = await ports.verifyDevice(workspace.id, input.id)
    const plan = deviceLogPlan(device)
    const { stdout } = await ports.execute(plan.file, plan.args, { timeout: 15_000, maxBuffer: 128 * 1024, windowsHide: true })
    const current = await ports.currentWorkspace()
    if (current.id !== workspace.id) throw new Error('Workspace or emulator changed. Try again.')
    return { workspaceId: workspace.id, id: input.id, source: plan.source, lines: nativeLogLines(stdout) }
  }
  async function start(input: { workspaceId?: string; id?: string } = {}) {
    const key = input.workspaceId
    if (key && streams.has(key) && (('snapshot' in streams.get(key)!) ? streams.get(key)!.state : streams.get(key)!.state) !== 'stopped') throw new Error('A log stream is already running in this workspace. Stop it first.')
    if (key) streams.set(key, STARTING)
    try {
      const workspace = await ports.currentWorkspace()
      if (workspace.id !== input.workspaceId) throw new Error('Workspace changed. Try again.')
      const device = await ports.verifyDevice(workspace.id, input.id)
      const plan = logStreamPlan(device)
      const handle = ports.createStream(plan, workspace.id, ports.onChange)
      streams.set(workspace.id, handle)
      handle.start()
      await ports.addPid(handle.child?.pid)
      if (handle.state !== 'running') throw new Error('error' in handle.snapshot() ? handle.snapshot().error || 'The log stream could not start.' : 'The log stream could not start.')
      return 'Streaming native errors from the emulator. Device logs may include other apps and are never sent to an agent.'
    } catch (error) { if (key && streams.get(key) === STARTING) streams.delete(key); throw error }
  }
  async function stop(id?: string) {
    const value = streams.get(id ?? '')
    if (!value || !('stop' in value) || value.state === 'stopped') throw new Error('No log stream is running in this workspace.')
    value.stop()
    return 'Log stream stopped. The lines stay until the next stream.'
  }
  function dispose() { for (const value of streams.values()) if ('stop' in value) value.stop() }
  return { snapshot, deviceLogs, start, stop, dispose }
}
