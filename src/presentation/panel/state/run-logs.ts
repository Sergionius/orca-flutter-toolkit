import { atom, set } from 'orca'
import type { RunLogPage, RunLogRecord } from '../../../contracts/run-logs.ts'

export const records = atom<RunLogRecord[]>([])
export const page = atom<RunLogPage | null>(null)
export const loading = atom(false)
export const error = atom<string | null>(null)
export const historical = atom(false)
export const newAvailable = atom(false)
let contextKey = ''
export function resetRunLogs(key = ''): void {
  contextKey = key; set(records, []); set(page, null); set(loading, false); set(error, null); set(historical, false); set(newAvailable, false)
}
export function isCurrent(key: string): boolean { return key === contextKey }
export function setContext(key: string): void { if (key !== contextKey) resetRunLogs(key) }
