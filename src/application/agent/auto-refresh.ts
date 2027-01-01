import type { ManagedRun } from '../run/ports.ts'
import type { RefreshRequest, RefreshResult } from '../run/refresh-coordinator.ts'
import type { AgentActivity, AgentActivityEvent, AgentChangeTracker, AgentFileSnapshot } from './ports.ts'
import { classifyRefreshPaths } from '../../domain/run/refresh-policy.ts'
import type { AgentIntegrationState, AgentAutoRefreshMode } from '../../contracts/agent.ts'

export type { AgentAutoRefreshMode }
export type AgentAutoRefreshOptions = {
  activity: AgentActivity
  refresh: (input: RefreshRequest & { workspaceId: string; runId: string }) => Promise<RefreshResult>
  setting: () => Promise<unknown>
  tracker: (root: string) => AgentChangeTracker
  stabilizationMs?: number
  onChange?: () => void
  log?: (message: string) => void
  agentEventsAvailable?: boolean
  agentBridgeEnabled?: () => Promise<boolean>
  verifiedRefresh?: (run: ManagedRun, initiator: AgentActivityEvent | null) => void
}

type Cycle = {
  baseline: Promise<AgentFileSnapshot | null>
  participants: Set<string>
  owners: Set<string>
  sessions: Set<string>
  initiator?: AgentActivityEvent
  timer?: ReturnType<typeof setTimeout>
  abort: AbortController
  generation: number
  submitted: boolean
}
type Watch = {
  run: ManagedRun
  tracker: AgentChangeTracker
  cycle?: Cycle
  mode?: AgentAutoRefreshMode
  status: AgentIntegrationState['status']
  reason: string | null
  code: AgentIntegrationState['reasonCode']
  operation: 'reload' | 'restart' | null
  lastOperation: AgentIntegrationState['lastOperation']
  lastMessage: string | null
}

const modeOf = (value: unknown): AgentAutoRefreshMode => value === 'off' || value === 'reload' ? value : 'smart'
const versionOf = (snapshot: AgentFileSnapshot) => JSON.stringify([...snapshot].map(([path, value]) => [path, value.hash]).sort(([a], [b]) => a.localeCompare(b)))

async function snapshot(tracker: AgentChangeTracker, signal: AbortSignal): Promise<AgentFileSnapshot | null> {
  try {
    if (!tracker.inspect) return await tracker.snapshot(signal)
    const result = await tracker.inspect(signal)
    return result.reliable ? result.snapshot : null
  } catch { return null }
}

export function createAgentAutoRefresh(options: AgentAutoRefreshOptions) {
  const watches = new Map<string, Watch>()
  let disposed = false
  let override: AgentAutoRefreshMode | undefined
  const mode = async () => override ?? modeOf(await options.setting().catch(() => 'off'))
  const notify = () => options.onChange?.()
  const active = (watch: Watch) => !disposed && !watch.run.done && watches.get(watch.run.workspaceId!) === watch
  const ready = (watch: Watch) => active(watch) && watch.run.supportsRestart && watch.run.started && options.agentEventsAvailable !== false

  function update(watch: Watch, status: Watch['status'], code: Watch['code'] = null, reason: string | null = null) {
    watch.status = status
    watch.code = code
    watch.reason = reason
    if (status !== 'refreshing') watch.operation = null
    notify()
  }

  function cancel(watch: Watch) {
    const cycle = watch.cycle
    if (!cycle) return
    clearTimeout(cycle.timer)
    cycle.abort.abort()
    watch.cycle = undefined
  }

  async function state(workspaceId: string | null, packageName: string | null): Promise<AgentIntegrationState> {
    const selected = await mode()
    const bridge = await options.agentBridgeEnabled?.().catch(() => undefined)
    const watch = workspaceId ? watches.get(workspaceId) : undefined
    const available = !!watch && ready(watch) && (!packageName || packageName === watch.run.packageName) && selected !== 'off'
    const status = selected === 'off' ? 'disabled' : available ? watch.status : 'unavailable'
    const reasonCode = !workspaceId ? 'no_workspace' : selected === 'off' ? 'disabled' : options.agentEventsAvailable === false ? 'agent_events_unavailable' : !available ? 'no_debug_session' : watch.code
    return {
      workspaceId, packageName, mode: selected, status, reasonCode,
      reason: available ? watch.reason : null, refreshAvailable: available,
      refreshExpected: available && (status === 'tracking' || status === 'waiting' || status === 'refreshing'),
      currentOperation: available ? watch.operation : null,
      lastOperation: available ? watch.lastOperation : null, lastMessage: available ? watch.lastMessage : null,
      agentEvents: options.agentEventsAvailable === false ? 'unavailable' : 'available',
      agentBridge: bridge === undefined ? 'unavailable' : bridge ? 'enabled' : 'disabled'
    }
  }

  async function inspect(watch: Watch, cycle: Cycle, generation: number) {
    try {
    const current = () => active(watch) && watch.cycle === cycle && cycle.generation === generation && !cycle.abort.signal.aborted
    const finish = (status: Watch['status'], code: Watch['code'] = null, reason: string | null = null) => {
      if (!current()) return
      cancel(watch)
      update(watch, status, code, reason)
    }
    const before = await cycle.baseline
    if (!current()) return
    const after = await snapshot(watch.tracker, cycle.abort.signal)
    if (!current()) return
    if (!before || !after) return finish('error', 'file_state_unreliable', 'File state could not be verified.')
    const paths = [...new Set([...before.keys(), ...after.keys()])].filter(path => before.get(path)?.hash !== after.get(path)?.hash)
    const category = classifyRefreshPaths(paths)
    const automation = watch.mode
    if (!automation || automation === 'off' || category === 'ignore' || !paths.length) return finish('idle')
    if (category === 'rebuild') return finish('manual action required', 'native_rebuild_required', 'Native changes require a new Run.')
    if (automation === 'reload' && category === 'restart') return finish('manual action required', 'manual_restart_required', 'These changes require Hot Restart.')
    if (!ready(watch)) return finish('unavailable', 'unsupported_session')
    cycle.submitted = true
    watch.operation = category
    update(watch, 'refreshing')
    try {
      const result = await options.refresh({ workspaceId: watch.run.workspaceId!, runId: watch.run.history.id, mode: category,
        source: 'agent', automatic: true, automation, version: versionOf(after), isCurrent: current })
      if (!current()) return
      if (result.skipped) return finish('idle', result.reason === 'already_applied' ? 'already_applied' : null)
      if (result.confirmation && result.confirmation === watch.run.lastRefresh?.()) {
        const unique = cycle.owners.size === 1 && cycle.sessions.size === 1 && result.confirmation.sources.length === 1
        options.verifiedRefresh?.(watch.run, unique ? cycle.initiator ?? null : null)
      }
      watch.lastOperation = result.mode ?? category
      watch.lastMessage = result.message
      finish(watch.lastOperation === 'restart' ? 'restart complete' : 'reload complete')
    } catch (error) {
      finish('error', 'refresh_failed', error instanceof Error ? error.message : String(error))
    }
    } catch (error) {
      if (cycle.abort.signal.aborted) return
      cancel(watch)
      const message = error instanceof Error ? error.message : String(error)
      update(watch, 'error', 'refresh_failed', `Agent refresh failed: ${message}`)
      options.log?.(`Agent refresh failed: ${message}`)
    }
  }

  function onEvent(event: AgentActivityEvent) {
    const watch = watches.get(event.workspaceId)
    if (!watch || !ready(watch) || !watch.mode || watch.mode === 'off') return
    let cycle = watch.cycle
    if (event.state === 'working') {
      if (cycle?.submitted) { cancel(watch); cycle = undefined }
      if (!cycle) {
        const abort = new AbortController()
        cycle = { abort, participants: new Set(), owners: new Set(), sessions: new Set(), baseline: snapshot(watch.tracker, abort.signal), generation: 0, submitted: false }
        watch.cycle = cycle
      }
      cycle.participants.add(event.agentId)
      cycle.owners.add(event.agentId)
      if (event.sessionId) cycle.sessions.add(event.sessionId)
      clearTimeout(cycle.timer)
      cycle.generation++
      update(watch, 'tracking')
      return
    }
    if (!cycle || cycle.submitted || !cycle.participants.has(event.agentId)) return
    clearTimeout(cycle.timer)
    const generation = ++cycle.generation
    if (event.state !== 'done') return update(watch, 'waiting', 'waiting_for_agent', 'The agent is waiting for input.')
    const accepted = event.outcome === 'success' || event.outcome === null || (event.outcome === 'unknown' && watch.mode !== 'reload')
    if (!accepted) {
      cancel(watch)
      const message = event.outcome === 'unknown' ? 'Agent completion was not confirmed.' : event.outcome === 'cancelled' ? 'The agent was cancelled.' : 'The agent did not finish successfully.'
      return update(watch, 'error', 'agent_failed', message)
    }
    cycle.initiator = event
    if (event.sessionId) cycle.sessions.add(event.sessionId)
    cycle.participants.delete(event.agentId)
    if (cycle.participants.size) return
    cycle.timer = setTimeout(() => { void inspect(watch, cycle, generation) }, options.stabilizationMs ?? 250)
  }

  function detach(run: ManagedRun) {
    const watch = watches.get(run.workspaceId!)
    if (watch?.run !== run) return
    watches.delete(run.workspaceId!)
    cancel(watch)
    delete run.captureRefreshVersion
  }

  function attach(run: ManagedRun) {
    // Flutter reports supportsRestart only after app.start, later than onLaunch.
    if (disposed || run.done || run.mode !== 'debug' || !run.root || !run.workspaceId) return
    const previous = watches.get(run.workspaceId)
    if (previous) detach(previous.run)
    const watch: Watch = { run, tracker: options.tracker(run.root), status: 'idle', reason: null, code: null, operation: null, lastOperation: null, lastMessage: null }
    watches.set(run.workspaceId, watch)
    void mode().then(value => { if (active(watch)) watch.mode = override ?? value })
    // Compare the same package snapshot for manual and automatic refreshes. No idle polling.
    run.captureRefreshVersion = () => {
      const cycle = watch.cycle
      if (!cycle) return undefined
      return snapshot(watch.tracker, cycle.abort.signal).then(files => files ? versionOf(files) : undefined)
    }
    void run.closed.then(() => detach(run))
  }

  const unsubscribe = options.activity.subscribe(onEvent)
  return {
    attach, detach, state,
    setMode(value: AgentAutoRefreshMode) {
      override = value
      for (const watch of watches.values()) {
        if (watch.mode === value) continue
        cancel(watch)
        watch.mode = value
        update(watch, value === 'off' ? 'disabled' : 'idle')
      }
    },
    dispose() {
      disposed = true
      unsubscribe()
      for (const watch of watches.values()) detach(watch.run)
    }
  }
}
