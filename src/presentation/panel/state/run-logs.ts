import { atom, derived, read, set } from 'orca'
import type { RunLogFilter, RunLogLevel, RunLogRecord } from '../../../contracts/run-logs.ts'
import { filterRunLogs } from '../../../domain/run/logs.ts'

export const records = atom<RunLogRecord[]>([])
export const loading = atom(false)
export const error = atom<string | null>(null)
export const search = atom('')
export const level = atom<'all' | RunLogLevel>('all')
export const selectedRecord = atom('')
export const clearFailed = atom(false)
export const copyMessage = atom<string | null>(null)

export function currentFilter(): RunLogFilter {
  const text = read(search).trim()
  const selected = read(level)
  return { ...(text ? { text } : {}), ...(selected !== 'all' ? { level: selected } : {}) }
}
export const matches = derived(() => filterRunLogs(read(records), currentFilter()))

export function resetRunLogs(): void {
  set(records, []); set(loading, false); set(error, null); set(search, ''); set(level, 'all')
  set(selectedRecord, ''); set(clearFailed, false); set(copyMessage, null)
}
