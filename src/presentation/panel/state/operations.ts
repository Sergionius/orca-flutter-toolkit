import { atom, set } from 'orca'

export const pending = atom(false)
export const result = atom<{ tone: 'success' | 'danger'; text: string } | null>(null)
export const fallback = atom<{ message: string; externalUrl: string } | null>(null)
export function resetOperationsState(): void { set(pending, false); set(result, null); set(fallback, null) }

export function sanitizeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/(?:https?|wss?):\/\/\S+/g, '[link]').slice(0, 1500)
}
