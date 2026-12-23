import type { ManagedRun } from './ports.ts'

export type RefreshMode = 'reload' | 'restart'
export type RefreshSource = 'panel' | 'save' | 'cli' | 'agent'
export type RefreshAutomation = 'off' | 'reload' | 'smart'

export type RefreshRequest = {
  mode: RefreshMode
  source: RefreshSource
  automatic?: boolean
  automation?: RefreshAutomation
  version?: string
  paths?: readonly string[]
}

export type RefreshResult = {
  message: string
  mode?: RefreshMode
  skipped?: boolean
  reason?: 'disabled' | 'manual_action_required' | 'already_applied' | 'stopped'
}

export type RefreshCoordinator = {
  request(request: RefreshRequest): Promise<RefreshResult>
  markApplied(version: string): void
  cancel(): void
  dispose(): void
}

type Waiter = { resolve: (result: RefreshResult) => void; reject: (error: Error) => void }
type Pending = { mode: RefreshMode; requests: RefreshRequest[]; waiters: Waiter[] }

const skipped = (reason: RefreshResult['reason'], message: string): RefreshResult => ({ skipped: true, reason, message })

export function createRefreshCoordinator(run: ManagedRun): RefreshCoordinator {
  let current: Pending | null = null
  let pending: Pending | null = null
  let disposed = false
  const appliedVersions = new Set<string>()

  const compatible = (request: RefreshRequest): RefreshResult | null => {
    if (disposed || run.done) return skipped('stopped', 'Flutter session ended.')
    if (request.automatic && request.automation === 'off') return skipped('disabled', 'Automatic refresh is disabled.')
    if (request.automatic && request.mode === 'restart' && request.automation === 'reload') {
      return skipped('manual_action_required', 'These changes require a manual Hot Restart.')
    }
    if (request.automatic && request.version && appliedVersions.has(request.version)) {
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
    const mode = batch.mode
    const versions = batch.requests.map((request) => request.version).filter((version): version is string => Boolean(version))
    try {
      const reason = batch.requests.at(-1)?.source === 'save' ? 'save' : undefined
      const message = await run.restart(mode === 'restart', reason)
      for (const version of versions) markApplied(version)
      return { message, mode }
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error))
    }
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
    if (version) appliedVersions.add(version)
  }

  return {
    request,
    markApplied,
    cancel,
    dispose() {
      if (disposed) return
      disposed = true
      cancel()
    }
  }
}
