import { atom, set } from 'orca'
import type { RunLogPage, RunLogRecord } from '../../../contracts/run-logs.ts'

export const records = atom<RunLogRecord[]>([])
export const page = atom<RunLogPage | null>(null)
export const loading = atom(false)
export const error = atom<string | null>(null)
export const historical = atom(false)
export const newAvailable = atom(false)
export const search = atom('')
export const level = atom<'all' | 'info' | 'warning' | 'error'>('all')
export const clearArmed = atom(false)
export const copyMessage = atom<string | null>(null)
let contextKey = ''
export function resetRunLogs(key = ''): void {
  contextKey = key; set(records, []); set(page, null); set(loading, false); set(error, null); set(historical, false); set(newAvailable, false); set(search, ''); set(level, 'all'); set(clearArmed, false); set(copyMessage, null)
}
export function isCurrent(key: string): boolean { return key === contextKey }
export function setContext(key: string): void { if (key !== contextKey) resetRunLogs(key) }
