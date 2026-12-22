import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { logHistory, logLines } from '../state/session.ts'
import { tab } from '../state/navigation.ts'
import { clearFailed, copyMessage, currentFilter, error, loading, records, resetRunLogs } from '../state/run-logs.ts'

export function createRunLogActions(rpc: PanelClient, workspaceId: () => string | null, packageName: () => string | null, generation: () => number) {
  const scope = (runId: string) => ({ workspaceId: workspaceId() ?? '', packageName: packageName(), runId })
  const key = () => {
    const history = read(logHistory)
    return JSON.stringify([generation(), workspaceId(), packageName(), history?.historyId, history?.clearRevision])
  }
  let context = ''
  let pending = false
  function reset() {
    context = ''; pending = false; resetRunLogs()
  }
  function syncContext() {
    if (context !== key()) { reset(); context = key() }
  }

  // Pages are a transport limit only. Keep the whole retained history in chronological order.
  async function open(): Promise<void> {
    syncContext()
    const history = read(logHistory)
    if (!history || read(tab) !== 'logs') return
    if (read(loading)) { pending = true; return }
    const requestKey = context
    const valid = () => requestKey === context && requestKey === key()
    let rows = read(records).filter(row => row.id >= (history.firstId ?? Infinity))
    let afterId = rows.at(-1)?.id ?? 0
    if (afterId === history.lastId && !read(error)) return
    set(loading, true); set(error, null)
    try {
      do {
        const page = await rpc.request('flutter.runLogs', { ...scope(history.historyId), limit: 100, afterId })
        if (!valid() || page.historyId !== history.historyId || page.clearRevision !== history.clearRevision) return
        rows = rows.filter(row => row.id >= (page.firstId ?? Infinity))
        rows.push(...page.records)
        if (!page.hasNext || page.pageLastId === null || page.pageLastId <= afterId) break
        afterId = page.pageLastId
        // Finish a bounded snapshot even when the app writes faster than the panel reads.
      } while (afterId < (history.lastId ?? 0))
      set(records, rows)
    } catch (reason) {
      if (valid()) set(error, reason instanceof Error ? reason.message : 'Could not read application logs.')
    } finally {
      if (valid()) {
        set(loading, false)
        if (pending) { pending = false; observe() }
      }
    }
  }
  function observe() {
    syncContext()
    if (read(tab) === 'logs' && !read(error) && (read(records).at(-1)?.id ?? null) !== read(logHistory)?.lastId) void open()
  }
  async function copy() {
    const history = read(logHistory); const rows = read(records)
    if (!history || !rows.length) return
    const requestKey = key()
    try {
      await rpc.request('flutter.copyRunLogs', { ...scope(history.historyId), fromId: rows[0].id, toId: rows[rows.length - 1].id, filter: currentFilter() })
      if (requestKey === key()) set(copyMessage, 'Logs copied.')
    } catch { if (requestKey === key()) set(copyMessage, 'Clipboard is unavailable.') }
  }
  async function clear() {
    const history = read(logHistory)
    if (!history) return
    const requestKey = key()
    set(clearFailed, false)
    try {
      const snapshot = await rpc.request('flutter.clearRunLogs', scope(history.historyId))
      // A newer state event may already have delivered the cleared history and fresh lines.
      if (requestKey !== key() || snapshot.logHistory?.historyId !== history.historyId) return
      set(logLines, snapshot.logs); set(logHistory, snapshot.logHistory)
      observe()
    } catch { if (requestKey === key()) set(clearFailed, true) }
  }
  return { open, observe, copy, clear, reset }
}
