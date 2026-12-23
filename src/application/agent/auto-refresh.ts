import type { ManagedRun } from '../run/ports.ts'
import type { RefreshResult } from '../run/refresh-coordinator.ts'
import type { AgentActivity, AgentActivityEvent, AgentChangeTracker, AgentFileSnapshot } from './ports.ts'
import { classifyRefreshPaths, type RefreshCategory } from '../../domain/run/refresh-policy.ts'
import type { AgentIntegrationState, AgentIntegrationStatus } from '../../contracts/agent.ts'

export type AgentAutoRefreshMode = 'off' | 'reload' | 'smart'
export type AgentAutoRefreshOptions = {
  activity: AgentActivity
  refresh: (input: { workspaceId: string; runId: string; mode: 'reload' | 'restart'; source: 'agent'; automatic: true; automation: AgentAutoRefreshMode; version: string }) => Promise<RefreshResult>
  setting: () => Promise<unknown>
  tracker: (root: string) => AgentChangeTracker
  stabilizationMs?: number
  onChange?: () => void
  log?: (message: string) => void
  agentEventsAvailable?: boolean
  agentBridgeEnabled?: () => Promise<boolean>
}

type Cycle = { baseline: AgentFileSnapshot; cancelled: boolean; timer?: ReturnType<typeof setTimeout>; generation: number; participants: Set<string>; startedAt: number }
type Watch = { run: ManagedRun; tracker: AgentChangeTracker; abort: AbortController; stop: () => void; cycle: Cycle | null; baseline: AgentFileSnapshot | null }

const modeOf = (value: unknown): AgentAutoRefreshMode => value === 'off' || value === 'reload' || value === 'smart' ? value : 'smart'
const active = (event: AgentActivityEvent) => event.state === 'working' || event.state === 'blocked' || event.state === 'waiting'
const successfulDone = (event: AgentActivityEvent) => event.state === 'done' && event.outcome === 'success'

export function createAgentAutoRefresh(options: AgentAutoRefreshOptions) {
  const watches = new Map<string, Watch>()
  let disposed = false
  let modeOverride: AgentAutoRefreshMode | null = null
  const states = new Map<string, AgentIntegrationState>()

  const notify = () => { options.onChange?.() }
  const mode = () => modeOverride ? Promise.resolve(modeOverride) : options.setting().then(modeOf)
  const setStatus = (workspaceId: string, patch: Partial<AgentIntegrationState>) => {
    const current = states.get(workspaceId) ?? { workspaceId, packageName: null, mode: modeOverride ?? 'smart', status: 'idle' as AgentIntegrationStatus, reason: null, reasonCode: null, refreshAvailable: false, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: options.agentEventsAvailable === false ? 'unavailable' : 'available', agentBridge: 'unavailable' as const }
    states.set(workspaceId, { ...current, ...patch })
  }
  const state = async (workspaceId: string | null, packageName: string | null): Promise<AgentIntegrationState> => {
    const selected = await mode()
    if (!workspaceId) return { workspaceId: null, packageName, mode: selected, status: 'unavailable', reason: 'No Flutter workspace is selected.', reasonCode: 'no_workspace', refreshAvailable: false, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: options.agentEventsAvailable === false ? 'unavailable' : 'available', agentBridge: 'unavailable' }
    const current = states.get(workspaceId)
    const bridge = options.agentBridgeEnabled ? await options.agentBridgeEnabled().then((enabled) => enabled ? 'enabled' as const : 'disabled' as const).catch(() => 'unavailable' as const) : 'unavailable' as const
    const watch = watches.get(workspaceId)
    const available = Boolean(watch && !watch.run.done && watch.run.mode === 'debug' && watch.run.supportsRestart && options.agentEventsAvailable !== false && selected !== 'off')
    const fallback = { workspaceId, packageName, status: available ? 'idle' as AgentIntegrationStatus : 'unavailable' as AgentIntegrationStatus, reason: available ? null : (selected === 'off' ? 'Automatic refresh is disabled.' : 'No supported debug session is running.'), reasonCode: available ? null : (selected === 'off' ? 'disabled' as const : 'no_debug_session' as const), refreshAvailable: available, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null }
    return { ...fallback, ...current, workspaceId, packageName, mode: selected, refreshAvailable: available, refreshExpected: available && current?.status !== 'idle' && current?.status !== 'unavailable' && current?.status !== 'disabled', agentEvents: options.agentEventsAvailable === false ? 'unavailable' : 'available', agentBridge: bridge }
  }
  const setMode = (value: AgentAutoRefreshMode) => { modeOverride = value; for (const id of states.keys()) setStatus(id, { mode: value, status: value === 'off' ? 'disabled' : 'idle', reason: value === 'off' ? 'Automatic refresh is disabled.' : null, reasonCode: value === 'off' ? 'disabled' : null, currentOperation: null, refreshExpected: false }); notify() }

  const inspect = async (watch: Watch, cycle: Cycle, generation: number) => {
    if (disposed || watch.cycle !== cycle || cycle.cancelled || generation !== cycle.generation || watch.run.done) return
    const detailed = watch.tracker.inspect ? await watch.tracker.inspect(watch.abort.signal) : { snapshot: await watch.tracker.snapshot(watch.abort.signal), reliable: true, diagnostics: [] as string[] }
    if (disposed || watch.cycle !== cycle || cycle.cancelled || generation !== cycle.generation) return
    const changes = diffSnapshots(cycle.baseline, detailed.snapshot, detailed.reliable ? [] : detailed.diagnostics)
    if (!detailed.reliable || !changes.reliable) {
      setStatus(watch.run.workspaceId!, { status: 'error', reason: [...changes.diagnostics].join('; ') || 'File state could not be verified.', reasonCode: 'file_state_unreliable', refreshExpected: false })
      options.log?.(`Agent refresh skipped: ${[...changes.diagnostics].join('; ') || 'file state could not be verified'}`)
      return
    }
    if (!changes.paths.length) return
    const selected = await mode()
    if (selected === 'off' || cycle.cancelled || watch.cycle !== cycle || generation !== cycle.generation) return
    if (changes.category === 'ignore') return
    if (changes.category === 'rebuild') {
      setStatus(watch.run.workspaceId!, { status: 'manual action required', reason: 'Native changes require a new Run.', reasonCode: 'native_rebuild_required', refreshExpected: false })
      options.log?.('Agent refresh skipped: native changes require a new Run.')
      notify()
      return
    }
    if (selected === 'reload' && changes.category === 'restart') {
      setStatus(watch.run.workspaceId!, { status: 'manual action required', reason: 'These changes require Hot Restart.', reasonCode: 'manual_restart_required', refreshExpected: false })
      notify()
      return
    }
    const refreshMode = changes.category === 'restart' ? 'restart' : 'reload'
    setStatus(watch.run.workspaceId!, { status: 'refreshing', reason: null, reasonCode: null, currentOperation: refreshMode, refreshExpected: true })
    const version = snapshotVersion(detailed.snapshot)
    try {
      const result = await options.refresh({
        workspaceId: watch.run.workspaceId ?? '',
        runId: watch.run.history.id,
        mode: refreshMode,
        source: 'agent',
        automatic: true,
        automation: selected,
        version
      })
      const operation = refreshMode === 'restart' ? 'restart' : 'reload'
      setStatus(watch.run.workspaceId!, { status: operation === 'restart' ? 'restart complete' : 'reload complete', lastOperation: operation, lastMessage: result.message, reason: null, reasonCode: null, currentOperation: null, refreshExpected: false })
      options.log?.(result.message)
    } catch (error) {
      setStatus(watch.run.workspaceId!, { status: 'error', reason: error instanceof Error ? error.message : String(error), reasonCode: 'refresh_failed', currentOperation: null, refreshExpected: false })
      options.log?.(`Agent refresh failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (watch.cycle === cycle) watch.cycle = null
      notify()
    }
  }

  const schedule = (watch: Watch, cycle: Cycle) => {
    if (cycle.timer) clearTimeout(cycle.timer)
    const generation = ++cycle.generation
    cycle.timer = setTimeout(() => { void inspect(watch, cycle, generation) }, options.stabilizationMs ?? 250)
  }

  const onEvent = (event: AgentActivityEvent) => {
    const watch = watches.get(event.workspaceId)
    if (!watch || watch.run.done) return
    const events = options.activity.current(event.workspaceId)
    if (event.state === 'working') {
      setStatus(event.workspaceId, { status: 'tracking', reason: null, reasonCode: null, refreshExpected: true })
      if (watch.cycle && Date.now() - watch.cycle.startedAt < 10 * 60_000 && !watch.cycle.participants.has(event.agentId)) {
        watch.cycle.participants.add(event.agentId)
        if (watch.cycle.timer) clearTimeout(watch.cycle.timer)
        notify()
        return
      }
      if (watch.cycle) {
        watch.cycle.cancelled = true
        if (watch.cycle.timer) clearTimeout(watch.cycle.timer)
        watch.cycle = null
      }
      void watch.tracker.snapshot(watch.abort.signal).then((baseline) => {
        if (watch.run.done || disposed || !events.some((item) => item.agentId === event.agentId && item.state === 'working')) return
        watch.baseline = baseline
        watch.cycle = { baseline, cancelled: false, generation: 0, participants: new Set([event.agentId]), startedAt: Date.now() }
        notify()
      }).catch(() => {})
      return
    }
    const cycle = watch.cycle
    if (!cycle) return
    if (event.state === 'blocked' || event.state === 'waiting') {
      setStatus(event.workspaceId, { status: 'waiting', reason: event.state === 'blocked' ? 'The agent is blocked.' : 'The agent is waiting for input.', reasonCode: 'waiting_for_agent', refreshExpected: true })
      if (cycle.timer) clearTimeout(cycle.timer)
      notify()
      return
    }
    if (!successfulDone(event)) {
      cycle.cancelled = true
      setStatus(event.workspaceId, { status: 'error', reason: event.outcome === 'cancelled' ? 'The agent was cancelled.' : 'The agent did not finish successfully.', reasonCode: 'agent_failed', refreshExpected: false })
      if (cycle.timer) clearTimeout(cycle.timer)
      watch.cycle = null
      notify()
      return
    }
    const othersWorking = events.some((item) => item.agentId !== event.agentId && cycle.participants.has(item.agentId) && active(item))
    if (!othersWorking) schedule(watch, cycle)
  }

  const waitUntilRunning = async (watch: Watch) => {
    while (!disposed && !watch.run.done && !watch.abort.signal.aborted && (watch.run.state !== 'running' || !watch.run.supportsRestart)) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    if (disposed || watch.run.done || watch.abort.signal.aborted) return
    watch.baseline = await watch.tracker.snapshot(watch.abort.signal)
    if (watch.run.done || watch.abort.signal.aborted) return
    watch.cycle = null
    options.log?.('Agent refresh observation ready.')
  }

  const attach = (run: ManagedRun) => {
    if (disposed || run.mode !== 'debug' || !run.supportsRestart || !run.root || !run.workspaceId) return
    setStatus(run.workspaceId, { packageName: run.packageName ?? null, status: 'idle', reason: null, reasonCode: null, refreshAvailable: true, refreshExpected: false })
    const abort = new AbortController()
    const tracker = options.tracker(run.root)
    const watch: Watch = { run, tracker, abort, cycle: null, baseline: null, stop: () => {} }
    watch.stop = tracker.watch(() => {}, abort.signal)
    watches.set(run.workspaceId, watch)
    void waitUntilRunning(watch)
    void run.closed.finally(() => detach(run))
  }

  const detach = (run: ManagedRun) => {
    const watch = run.workspaceId ? watches.get(run.workspaceId) : undefined
    if (!watch || watch.run !== run) return
    watch.abort.abort()
    watch.stop()
    if (watch.cycle?.timer) clearTimeout(watch.cycle.timer)
    watches.delete(run.workspaceId!)
  }

  const unsubscribe = options.activity.subscribe(onEvent)
  return {
    attach,
    detach,
    state,
    setMode,
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribe()
      for (const watch of [...watches.values()]) detach(watch.run)
    }
  }
}

function snapshotVersion(snapshot: AgentFileSnapshot): string {
  return [...snapshot.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, value]) => `${path}:${value.hash}`).join('|')
}

type ChangeSummary = { created: string[]; changed: string[]; deleted: string[]; paths: string[]; category: RefreshCategory; reliable: boolean; diagnostics: string[] }

function diffSnapshots(previous: AgentFileSnapshot, current: AgentFileSnapshot, diagnostics: readonly string[] = []): ChangeSummary {
  const created: string[] = []
  const changed: string[] = []
  const deleted: string[] = []
  for (const [path, fingerprint] of current) {
    const old = previous.get(path)
    if (!old) created.push(path)
    else if (old.hash !== fingerprint.hash) changed.push(path)
  }
  for (const path of previous.keys()) if (!current.has(path)) deleted.push(path)
  const paths = [...created, ...changed, ...deleted].sort()
  return { created: created.sort(), changed: changed.sort(), deleted: deleted.sort(), paths, category: classifyRefreshPaths(paths), reliable: diagnostics.length === 0, diagnostics: [...diagnostics] }
}
