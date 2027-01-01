import type { ActivityCoordinator, ActivityReservation } from '../session/activity.ts'
import { createReloadForSave } from './reload.ts'
import type { RunLogClearInput, RunLogCopyInput, RunLogPage, RunLogPageInput } from '../../contracts/run-logs.ts'
import { filterRunLogs } from '../../domain/run/logs.ts'
import type { ManagedRun, RunKind, RunLaunchPlan, RunService, RunWorkspace } from './ports.ts'
import { createRefreshCoordinator, type RefreshRequest, type RefreshResult } from './refresh-coordinator.ts'

export type RunServicePorts = {
  workspace: {
    id(): string | null
    current(): Promise<RunWorkspace>
    packageName(): string | null
    preference(id: string): { configuration: string | null; device: { id: string; name: string } | null } | null | undefined
    remember(id: string, patch: { configuration?: string | null }): Promise<void>
    isCurrent(id: string): Promise<boolean>
  }
  configurations(workspace: RunWorkspace): { name: string; args?: string[] }[]
  prepare(workspace: RunWorkspace, configuration: unknown, kind: RunKind, device: { id: string; name: string } | null, mode: string, sdkPath: string): RunLaunchPlan & { cwd: string; deviceId?: string | null; device?: string | null }
  platformExists(path: string, platform: string): boolean
  isInside(root: string, path: string): boolean
  refreshMode(root: string, files: string[]): 'reload' | 'restart' | null
  createRun(plan: RunLaunchPlan, notify: () => void): ManagedRun
  activities: ActivityCoordinator
  onLaunch?: (run: ManagedRun) => void | Promise<void>
  onRefreshed?: (workspaceId: string, runId: string) => void
  onChange(): void
  copyToClipboard?: (value: string) => Promise<void>
  spawn?: () => void
}

const kinds: Record<string, RunKind> = {
  runDebug: { title: 'Flutter: Run', args: 'run --debug', mode: 'debug' },
  run: { title: 'Flutter: Run', args: 'run', mode: 'debug' },
  runProfile: { title: 'Flutter: Run (Profile)', args: 'run --profile', mode: 'profile' },
  runRelease: { title: 'Flutter: Run (Release)', args: 'run --release', mode: 'release' },
  attach: { title: 'Flutter: Attach', args: 'attach', mode: 'debug' }
}

export function createRunService(ports: RunServicePorts): RunService {
  const runs = new Map<string, ManagedRun>()
  const coordinators = new Map<ManagedRun, ReturnType<typeof createRefreshCoordinator>>()
  const last = new Map<string, string>()

  const output = (id?: string | null, packageName?: string | null) => {
    const run = runs.get(id ?? '') ?? null
    if (!run || (packageName !== undefined && run.packageName !== undefined && (run.packageName ?? null) !== packageName)) return null
    return run
  }
  const active = (id?: string | null) => {
    const run = output(id)
    return run && !run.done ? run : null
  }

  async function startRun(kindId = 'run') {
    const id = ports.workspace.id()
    if (!id) throw new Error('Focus a Flutter workspace first.')
    const reservation = ports.activities.reserve(id, 'run')
    try {
      const ws = await ports.workspace.current()
      if (ws.id !== id || !ws.path || !ports.workspace.packageName()) throw new Error('Select a local Flutter project first.')
      await launch(ws, kindId, reservation)
    } catch (error) {
      reservation.release()
      throw error
    }
  }

  async function launch(ws: RunWorkspace, kindId: string, reservation: ActivityReservation) {
    const kind = kinds[kindId]
    if (!kind) throw new Error(`Unknown run mode: ${kindId}`)
    const saved = ports.workspace.preference(ws.id)
    const selected = saved?.configuration ? ports.configurations(ws).find((item) => item.name === saved.configuration) : null
    if (saved?.configuration && !selected) {
      await ports.workspace.remember(ws.id, { configuration: null })
      throw new Error('The saved launch configuration was removed. Select another one or run again for defaults.')
    }
    const plan = { ...ports.prepare(ws, selected ?? { args: [] }, kind, saved?.device ?? null, ws.mode, ws.sdkPath), workspaceId: ws.id, packageName: ports.workspace.packageName() }
    const hostPlatformMap = { macos: 'macos', chrome: 'web', linux: 'linux', windows: 'windows' } as Record<string, string>
    const hostPlatform = hostPlatformMap[plan.deviceId as string]
    if (hostPlatform && !ports.platformExists(`${ws.path}/${hostPlatform}`, hostPlatform)) {
      throw new Error(`${hostPlatform} is not enabled for this project. Select a supported device.`)
    }
    if (plan.deviceId === saved?.device?.id && saved?.device) plan.device = saved.device.name
    if ([...runs.values()].some((run) => !run.done && run.deviceId === plan.deviceId && run.root === plan.cwd)) {
      throw new Error('This project is already running on that device.')
    }
    let run!: ManagedRun
    run = ports.createRun(plan, () => {
      if (runs.get(ws.id) !== run) {
        reservation.release()
        return
      }
      if (run.done) reservation.release()
      else reservation.setPhase(run.state === 'running' ? 'running' : 'starting')
      ports.onChange()
    })
    const metadata = run as ManagedRun & { workspaceId?: string; packageName?: string | null }
    metadata.workspaceId = ws.id
    metadata.packageName = plan.packageName ?? null
    const coordinator = createRefreshCoordinator(run, () => {
      if (runs.get(ws.id) === run) ports.onRefreshed?.(ws.id, run.history.id)
    })
    coordinators.set(run, coordinator)
    run.refresh = (request) => coordinator.request(request)
    run.lastRefresh = () => coordinator.lastConfirmation()
    run.closed.then(() => { coordinator.dispose(); coordinators.delete(run) })
    runs.set(ws.id, run)
    last.set(ws.id, kindId)
    ;(run as ManagedRun & { start?: () => void }).start?.()
    ports.onChange()
    if (run.done) throw new Error(run.error)
    await ports.onLaunch?.(run)
  }

  async function control(action: string, id?: string | null, guard?: import('./ports.ts').RunActionGuard) {
    if (guard && !guard.isCurrent()) throw new Error('Flutter session changed. Try again.')
    const targetId = id ?? (await ports.workspace.current()).id
    const run = active(targetId)
    if (!run) throw new Error('Nothing is running in this workspace.')
    if (guard && guard.run !== run) throw new Error('Flutter session changed. Try again.')
    if (!(await ports.workspace.isCurrent(targetId)) || active(targetId) !== run || (guard && !guard.isCurrent())) throw new Error('Flutter session changed. Try again.')
    if (action === 'stop') {
      await run.stop()
      if (run.error) throw new Error(run.error)
      return 'Stopped'
    }
    if (guard && (!guard.isCurrent() || active(targetId) !== guard.run)) throw new Error('Flutter session changed. Try again.')
    return (await refreshRun(run, { mode: action === 'restart' ? 'restart' : 'reload', source: 'panel' })).message
  }

  async function refreshRun(run: ManagedRun, request: RefreshRequest): Promise<RefreshResult> {
    const coordinator = coordinators.get(run)
    if (!coordinator) throw new Error('Flutter session changed. Try again.')
    return coordinator.request(request)
  }

  async function refresh(input: RefreshRequest & { workspaceId?: string | null; runId?: string }) {
    const targetId = input.workspaceId ?? (await ports.workspace.current()).id
    const run = output(targetId)
    if (!run || (input.runId && run.history.id !== input.runId)) throw new Error('Flutter session changed. Try again.')
    if (!(await ports.workspace.isCurrent(targetId)) && input.source !== 'agent') throw new Error('Workspace changed. Try again.')
    const { workspaceId: _workspaceId, runId: _runId, ...request } = input
    return refreshRun(run, request)
  }

  async function rerun() {
    const ws = await ports.workspace.current()
    const kind = last.get(ws.id)
    if (!kind) throw new Error('Nothing to rerun. Run the app first.')
    if (active(ws.id)) await control('stop', ws.id)
    if (!(await ports.workspace.isCurrent(ws.id))) throw new Error('Workspace changed during rerun.')
    return startRun(kind)
  }

  function checkedRun(input: { workspaceId: string; packageName: string | null; runId: string }): ManagedRun {
    if (!ports.workspace.id() || ports.workspace.id() !== input.workspaceId) throw new Error('Workspace changed. Try again.')
    if (ports.workspace.packageName() !== input.packageName) throw new Error('Package changed. Try again.')
    const run = output(input.workspaceId, input.packageName)
    if (!run || run.history.id !== input.runId) throw new Error('Flutter session changed. Try again.')
    return run
  }

  function runLogs(input: RunLogPageInput): RunLogPage {
    const run = checkedRun(input)
    const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 100)))
    const page = run.history.page({ limit, beforeId: input.beforeId, afterId: input.afterId, filter: input.filter })
    return { historyId: run.history.id, ...run.history.bounds(), records: page.records, pageFirstId: page.firstId, pageLastId: page.lastId, hasPrevious: page.hasPrevious, hasNext: page.hasNext, matchingCount: page.matchingCount }
  }

  async function clearRunLogs(input: RunLogClearInput) {
    const run = checkedRun(input)
    run.history.clear()
    ports.onChange()
  }

  async function copyRunLogs(input: RunLogCopyInput) {
    const run = checkedRun(input)
    if (!ports.copyToClipboard) throw new Error('Clipboard is unavailable.')
    const records = filterRunLogs(run.history.records, input.filter).filter((record) => record.id >= input.fromId && record.id <= input.toId)
    const text = records.map((record) => `${new Date(record.timestamp).toISOString()} [${record.level}] ${record.message}`).join('\n')
    try { await ports.copyToClipboard(text) } catch { throw new Error('Clipboard is unavailable.') }
  }

  return {
    startRun,
    launch,
    control,
    rerun,
    reloadForSave: (input) => createReloadForSave(active, (root, path) => ports.isInside(root, path), ports.refreshMode, input),
    refresh,
    active,
    output,
    runLogs,
    clearRunLogs,
    copyRunLogs,
    lastKind: (id) => last.get(id) ?? null,
    dispose() {
      for (const run of runs.values()) if (!run.done) run.signal('SIGTERM')
      for (const coordinator of coordinators.values()) coordinator.dispose()
      coordinators.clear()
      runs.clear()
    }
  }
}
