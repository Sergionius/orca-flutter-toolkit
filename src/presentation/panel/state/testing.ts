import { atom, set } from 'orca'
import type { TestSnapshot } from '../../../contracts/testing.ts'

export const tests = atom<TestSnapshot | null>(null)
export const testFiles = atom<string[]>([])
export const coverageWanted = atom(false)
export const testDevice = atom('')
export const testSelected = atom<string | null>(null)
export const testExpanded = atom<string[]>([])
export function resetTestingState(): void {
  set(tests, null); set(testFiles, []); set(coverageWanted, false); set(testDevice, ''); set(testSelected, null); set(testExpanded, [])
}
