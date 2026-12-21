import { atom } from 'orca'

export type PanelProblem = { severity: string; file: string; line: number; message: string; display: string }
export const problems = atom<PanelProblem[] | null>(null)
export const problemLevel = atom('all')
