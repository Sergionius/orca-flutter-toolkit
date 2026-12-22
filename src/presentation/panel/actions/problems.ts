import { set } from 'orca'
import { problems, type PanelProblem } from '../state/problems.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createProblemActions(rpc: Rpc, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>, t: (text: string, vars?: Record<string, unknown>) => string, open: (file: string) => Promise<void>) {
  return {
    analyze: () => void guarded(async () => { const request = generation(); set(problems, null); const found = await rpc.request('flutter.analyze', {}, { timeoutMs: 120000 }) as { problems: PanelProblem[] }; if (request !== generation()) return null; set(problems, found.problems); return found.problems.length === 0 ? t('No problems found.') : t('{count} problems.', { count: found.problems.length }) }),
    openFile: (file: string) => void guarded(async () => { await open(file); return null })
  }
}
