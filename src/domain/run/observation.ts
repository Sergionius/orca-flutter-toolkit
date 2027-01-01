import { parseDiagnostics, type Diagnostic } from './diagnostics.ts'
import { hideLogLinks } from './machine-state.ts'
import type { RunLogHistory } from './logs.ts'

type ManagedRun = { history: RunLogHistory; lastRefresh?(): {historyId: string; operationId: string; boundaryId: number | null; mode: string} | null }
type DiagnosticsFeedback = { agentLabel: string; count: number; at: number; operationId: string }

const MAX_ITEMS = 8

export type CollectedDiagnostics = {
  historyId: string
  since: 'refresh' | 'run'
  operation: 'reload' | 'restart' | 'run'
  boundaryId: number | null
  /** Log records since the boundary; zero means the app said nothing yet, not that it is fine. */
  observed: number
  items: Diagnostic[]
}

type Cache = { key: string; value: CollectedDiagnostics }
const caches = new WeakMap<ManagedRun, Cache>()
const feedback = new WeakMap<ManagedRun, DiagnosticsFeedback>()

const recordsAfter = (run: ManagedRun, boundaryId: number | null) => run.history.records
  .filter((record) => boundaryId == null || record.id > boundaryId)
  .map((record) => ({ id: record.id, message: hideLogLinks(record.message), level: record.level }))

/** Diagnostics after the last confirmed refresh of this Run, or after its start without one. */
export function collectDiagnostics(run: ManagedRun): CollectedDiagnostics {
  const confirmation = run.lastRefresh?.()
  const current = confirmation && confirmation.historyId === run.history.id ? confirmation : null
  const boundaryId = current?.boundaryId ?? null
  const since: CollectedDiagnostics['since'] = current ? 'refresh' : 'run'
  const operation = current ? (current.mode === 'restart' ? 'restart' : 'reload') : 'run'
  const bounds = run.history.bounds()
  const key = `${current?.operationId}:${bounds.lastId}:${bounds.clearRevision}:${boundaryId}:${bounds.firstId}`
  const cached = caches.get(run)
  if (cached && cached.key === key) return cached.value
  const records = recordsAfter(run, boundaryId)
  const value: CollectedDiagnostics = { historyId: run.history.id, since, operation, boundaryId, observed: records.length, items: parseDiagnostics(records, -Infinity) }
  caches.set(run, { key, value })
  return value
}

/** Fingerprints reported before the boundary: a restart repeats them, and they are not caused by the refresh. */
export function knownFingerprints(run: ManagedRun, boundaryId: number | null): Set<string> {
  if (boundaryId == null) return new Set()
  const before = run.history.records.filter((record) => record.id <= boundaryId).map((record) => ({ id: record.id, message: hideLogLinks(record.message) }))
  return new Set(parseDiagnostics(before, -Infinity).map((item) => item.fingerprint))
}

export function diagnosticsSnapshot(run: ManagedRun) {
  const collected = collectDiagnostics(run)
  return {
    historyId: collected.historyId,
    since: collected.since,
    boundaryId: collected.boundaryId,
    observed: collected.observed,
    count: collected.items.reduce((sum, item) => sum + item.count, 0),
    items: collected.items.slice(0, MAX_ITEMS).map((item) => ({ firstId: item.firstId, kind: item.kind, message: item.message.slice(0, 200), count: item.count })),
    feedback: feedback.get(run)?.operationId === run.lastRefresh?.()?.operationId ? feedback.get(run) ?? null : null
  }
}

export function recordDiagnosticsFeedback(run: ManagedRun, value: DiagnosticsFeedback): void {
  feedback.set(run, value)
}
