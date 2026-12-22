import { set } from 'orca'
import { pending, result, sanitizeError } from '../state/operations.ts'
import type { RequestState } from '../shared/requests.ts'

export function createOperationActions(requests: RequestState) {
  const fail = (error: unknown): void => set(result, { tone: 'danger', text: sanitizeError(error) })
  const guarded = async (work: () => Promise<string | void | null>): Promise<void> => {
    const request = requests.get()
    try {
      const message = await work()
      if (requests.current(request)) set(result, message ? { tone: 'success', text: message } : null)
    } catch (error) { if (requests.current(request)) fail(error) }
  }
  const selecting = async (action: () => Promise<void>): Promise<void> => {
    const request = requests.get(); set(pending, true)
    try { await action() } finally { if (requests.current(request)) set(pending, false) }
  }
  return { fail, guarded, selecting, current: () => requests.get() }
}

export type OperationActions = ReturnType<typeof createOperationActions>
