import type { ManagedRun } from './ports.ts'

export type RefreshMode = 'reload' | 'restart'
export type RefreshSource = 'panel' | 'save' | 'cli' | 'agent'
export type RefreshAutomation = 'off' | 'reload' | 'smart'

export type RefreshRequest = {
  mode: RefreshMode
  source: RefreshSource
  isCurrent?: () => boolean
  automatic?: boolean
  automation?: RefreshAutomation
  version?: string
  paths?: readonly string[]
}

export type RefreshConfirmation = {
  operationId: string
  generation: number
  mode: RefreshMode
  historyId: string
  boundaryId: number | null
  /** When Flutter confirmed the refresh. */
  at: number
  version?: string
  sources: RefreshSource[]
}

export type RefreshResult = {
  message: string
  mode?: RefreshMode
  skipped?: boolean
  reason?: 'disabled' | 'manual_action_required' | 'already_applied' | 'stopped'
  confirmation?: RefreshConfirmation
}

export type RefreshCoordinator = {
  request(request: RefreshRequest): Promise<RefreshResult>
  lastConfirmation(): RefreshConfirmation | null
  markApplied(version: string): void
  cancel(): void
  dispose(): void
}

type Waiter = { resolve: (result: RefreshResult) => void; reject: (error: Error) => void }
type Pending = { mode: RefreshMode; requests: RefreshRequest[]; waiters: Waiter[] }

const skipped = (reason: RefreshResult['reason'], message: string): RefreshResult => ({ skipped: true, reason, message })

export function createRefreshCoordinator(run: ManagedRun, onRefreshed?: (confirmation: RefreshConfirmation) => void): RefreshCoordinator {
  let current: Pending | null = null
  let pending: Pending | null = null
  let disposed = false
  let generation = 0
  let applied: { version: string; mode: RefreshMode } | undefined
  let confirmation: RefreshConfirmation | null = null

  const compatible = (request: RefreshRequest): RefreshResult | null => {
    if (disposed || run.done || request.isCurrent?.() === false) return skipped('stopped', 'Flutter session ended.')
    if (request.automatic && request.automation === 'off') return skipped('disabled', 'Automatic refresh is disabled.')
    if (request.automatic && request.mode === 'restart' && request.automation === 'reload') {
      return skipped('manual_action_required', 'These changes require a manual Hot Restart.')
    }
    if (request.automatic && request.version && applied?.version === request.version && (applied.mode === 'restart' || request.mode === 'reload')) {
      return skipped('already_applied', 'The requested file version was already applied.')
    }
    return null
  }

  const merge = (target: Pending, request: RefreshRequest, waiter: Waiter) => {
    if (request.mode === 'restart') target.mode = 'restart'
    target.requests.push(request)
    target.waiters.push(waiter)
  }

  const execute = async (batch: Pending): Promise<RefreshResult> => {
    const bounds = typeof run.history.bounds === 'function' ? run.history.bounds() : null
    const boundaryId = bounds?.lastId ?? null
    const capture = batch.requests.some(item => !item.automatic) ? run.captureRefreshVersion?.() : undefined
    const captured = capture ? await capture : undefined
    // Revalidate after an earlier operation finishes: its confirmation may cover this batch.
    const requests = batch.requests.filter((item, index) => {
      const skip = compatible(item)
      if (skip) batch.waiters[index].resolve(skip)
      return !skip
    })
    if (!requests.length) return skipped('stopped', 'No pending refresh.')
    const mode = requests.some(item => item.mode === 'restart') ? 'restart' : 'reload'
    const reason = requests.at(-1)?.source === 'save' ? 'save' : undefined
    const version = captured ?? requests.at(-1)?.version
    const message = await run.restart(mode === 'restart', reason)
    applied = version ? { version, mode } : undefined
    const next: RefreshConfirmation = {
      operationId: `refresh-${++generation}`,
      generation,
      mode,
      historyId: run.history.id,
      boundaryId,
      at: Date.now(),
      ...(version ? { version } : {}),
      sources: [...new Set(requests.map(item => item.source))]
    }
    confirmation = next
    if (!disposed && !run.done) onRefreshed?.(next)
    return { message, mode, confirmation: next }
  }

  const drain = async () => {
    if (current || !pending || disposed) return
    current = pending
    pending = null
    const batch = current
    try {
      const result = await execute(batch)
      for (const waiter of batch.waiters) waiter.resolve(result)
    } catch (error) {
      for (const waiter of batch.waiters) waiter.reject(error as Error)
    } finally {
      current = null
      void drain()
    }
  }

  const request = (request: RefreshRequest): Promise<RefreshResult> => {
    const immediate = compatible(request)
    if (immediate) return Promise.resolve(immediate)
    return new Promise<RefreshResult>((resolve, reject) => {
      if (!pending) pending = { mode: request.mode, requests: [], waiters: [] }
      merge(pending, request, { resolve, reject })
      void drain()
    })
  }

  const cancel = () => {
    const error = new Error('Refresh cancelled.')
    for (const waiter of pending?.waiters ?? []) waiter.reject(error)
    pending = null
  }

  const markApplied = (version: string) => {
    if (version) applied = { version, mode: 'reload' }
  }

  return {
    request,
    lastConfirmation: () => confirmation,
    markApplied,
    cancel,
    dispose() {
      if (disposed) return
      disposed = true
      cancel()
    }
  }
}
