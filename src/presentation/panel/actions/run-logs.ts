import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import type { RunLogPage, RunLogPageInput } from '../../../contracts/run-logs.ts'
import { logHistory } from '../state/session.ts'
import { activePackage } from '../state/workspace.ts'
import { error, historical, isCurrent, loading, newAvailable, page, records, setContext } from '../state/run-logs.ts'

type SnapshotLike = { workspaceId: string | null; packageName: string | null; logHistory: { historyId: string; lastId: number | null } | null }
export function createRunLogActions(rpc: PanelClient, workspaceId: () => string | null, packageName: () => string | null, generation: () => number, fail: (value: unknown) => void) {
  const key = (snapshot: SnapshotLike | null = null) => {
    const history = snapshot?.logHistory ?? read(logHistory)
    return `${snapshot?.workspaceId ?? workspaceId() ?? ''}\0${snapshot?.packageName ?? packageName() ?? ''}\0${history?.historyId ?? ''}`
  }
  const input = (runId: string) => ({ workspaceId: workspaceId() ?? '', packageName: packageName(), runId, limit: 100 })
  async function fetchPage(request: RunLogPageInput, mode: 'replace' | 'append' | 'observe', requestKey: string): Promise<void> {
    if (read(loading)) return
    const generationAtStart = generation(); set(loading, true); set(error, null)
    try {
      const found = await rpc.request('flutter.runLogs', request) as RunLogPage
      if (generationAtStart !== generation() || !isCurrent(requestKey)) return
      if (mode === 'append') set(records, [...read(records), ...found.records])
      else if (mode === 'observe') set(records, [...read(records), ...found.records.filter((record) => !read(records).some((current) => current.id === record.id))])
      else set(records, found.records)
      set(page, found)
      if (mode === 'observe') set(newAvailable, false)
    } catch (reason) { if (generationAtStart === generation() && isCurrent(requestKey)) { set(error, reason instanceof Error ? reason.message : 'Could not read application logs.'); fail(reason) } }
    finally { if (generationAtStart === generation() && isCurrent(requestKey)) set(loading, false) }
  }
  async function open(): Promise<void> {
    const history = read(logHistory); const runId = history?.historyId
    const requestKey = key()
    setContext(requestKey)
    if (!runId) return
    if (read(page)?.historyId === runId && !read(historical)) return
    await fetchPage(input(runId), 'replace', requestKey)
  }
  async function earlier(): Promise<void> {
    const current = read(page); if (!current?.historyId || current.pageFirstId === null || !current.hasPrevious) return
    await fetchPage({ ...input(current.historyId), beforeId: current.pageFirstId }, 'append', key())
  }
  async function latest(): Promise<void> {
    const history = read(logHistory); if (!history?.historyId) return
    set(historical, false); await fetchPage(input(history.historyId), 'replace', key())
  }
  function observe(snapshot: SnapshotLike): void {
    const nextKey = key(snapshot); setContext(nextKey)
    const history = snapshot.logHistory
    const current = read(page)
    if (!history?.historyId || !current || current.historyId !== history.historyId) return
    if (read(historical)) { if ((history.lastId ?? 0) > (current.lastId ?? 0)) set(newAvailable, true); return }
    if ((history.lastId ?? 0) > (current.lastId ?? 0)) void fetchPage({ ...input(history.historyId), afterId: current.lastId ?? 0 }, 'observe', nextKey)
  }
  return { open, earlier, latest, observe }
}
