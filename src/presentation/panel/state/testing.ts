import { atom } from 'orca'
import type { TestSnapshot } from '../../../contracts/testing.ts'

export const tests = atom<TestSnapshot | null>(null)
export const testFiles = atom<string[]>([])
export const coverageWanted = atom(false)
export const testDevice = atom('')
export const testSelected = atom<string | null>(null)
export const testExpanded = atom<string[]>([])
