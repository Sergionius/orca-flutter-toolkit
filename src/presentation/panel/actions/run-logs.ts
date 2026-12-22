import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import type { RunLogFilter, RunLogPage, RunLogPageInput } from '../../../contracts/run-logs.ts'
import { logHistory, logLines } from '../state/session.ts'
import { activePackage } from '../state/workspace.ts'
import { clearArmed, copyMessage, error, historical, isCurrent, level, loading, newAvailable, page, records, search, setContext } from '../state/run-logs.ts'

type SnapshotLike = { workspaceId: string | null; packageName: string | null; logHistory: { historyId: string; lastId: number | null } | null }
export function createRunLogActions(rpc: PanelClient, workspaceId: () => string | null, packageName: () => string | null, generation: () => number, fail: (value: unknown) => void) {
  const key = (snapshot: SnapshotLike | null = null) => {
    const history = snapshot?.logHistory ?? read(logHistory)
    return `${snapshot?.workspaceId ?? workspaceId() ?? ''}\0${snapshot?.packageName ?? packageName() ?? ''}\0${history?.historyId ?? ''}`
  }
  let requestSerial = 0
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  const filter = (): RunLogFilter | undefined => {
    const text = read(search).trim()
    const selected = read(level)
    return text || selected !== 'all' ? { ...(text ? { text } : {}), ...(selected !== 'all' ? { level: selected } : {}) } : undefined
  }
  const input = (runId: string) => ({ workspaceId: workspaceId() ?? '', packageName: packageName(), runId, limit: 100, filter: filter() })
  async function fetchPage(request: RunLogPageInput, mode: 'replace' | 'append' | 'observe', requestKey: string, serial = requestSerial): Promise<void> {
    if (read(loading)) return
    const generationAtStart = generation(); set(loading, true); set(error, null)
    try {
      const found = await rpc.request('flutter.runLogs', request) as RunLogPage
      if (generationAtStart !== generation() || serial !== requestSerial || !isCurrent(requestKey)) return
      if (mode === 'append') set(records, [...read(records), ...found.records])
      else if (mode === 'observe') set(records, [...read(records), ...found.records.filter((record) => !read(records).some((current) => current.id === record.id))])
      else set(records, found.records)
      set(page, found)
      if (mode === 'observe') set(newAvailable, false)
    } catch (reason) { if (generationAtStart === generation() && serial === requestSerial && isCurrent(requestKey)) { set(error, reason instanceof Error ? reason.message : 'Could not read application logs.'); fail(reason) } }
    finally { if (generationAtStart === generation() && serial === requestSerial && isCurrent(requestKey)) set(loading, false) }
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
  function refreshFiltered(): void {
    requestSerial++
    set(historical, false); set(newAvailable, false); set(page, null); set(records, [])
    const history = read(logHistory)
    if (history?.historyId) void fetchPage(input(history.historyId), 'replace', key(), requestSerial)
  }
  function setSearch(value: string): void {
    set(search, value)
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = setTimeout(refreshFiltered, value.trim() ? 150 : 0)
  }
  function setLevel(value: string): void { set(level, value as 'all' | 'info' | 'warning' | 'error'); refreshFiltered() }
  async function copy(): Promise<void> {
    const current = read(page); if (!current?.historyId || current.firstId === null || current.lastId === null) return
    try { await rpc.request('flutter.copyRunLogs', { ...input(current.historyId), fromId: current.firstId, toId: current.lastId }); set(copyMessage, 'Logs copied.') }
    catch (reason) { set(copyMessage, reason instanceof Error ? reason.message : 'Clipboard is unavailable.') }
  }
  async function clear(): Promise<void> {
    const current = read(page); const history = read(logHistory)
    if (!current?.historyId || !history?.historyId) return
    const snapshot = await rpc.request('flutter.clearRunLogs', { workspaceId: workspaceId() ?? '', packageName: packageName(), runId: current.historyId }) as SnapshotLike & { logs?: string[]; logHistory?: SnapshotLike['logHistory'] }
    set(records, []); set(page, null); set(historical, false); set(newAvailable, false); set(clearArmed, false)
    if (snapshot.logs) set(logLines, snapshot.logs)
    if (snapshot.logHistory) set(logHistory, snapshot.logHistory)
  }
  function observe(snapshot: SnapshotLike): void {
    const nextKey = key(snapshot); setContext(nextKey)
    const history = snapshot.logHistory
    const current = read(page)
    if (!history?.historyId || !current || current.historyId !== history.historyId) return
    if (read(historical)) { if ((history.lastId ?? 0) > (current.lastId ?? 0)) set(newAvailable, true); return }
    if ((history.lastId ?? 0) > (current.lastId ?? 0)) void fetchPage({ ...input(history.historyId), afterId: current.lastId ?? 0 }, 'observe', nextKey)
  }
  return { open, earlier, latest, observe, setSearch, setLevel, copy, clear }
}
