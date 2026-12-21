import { set } from 'orca'
import { result, sanitizeError } from '../state/operations.ts'

export function reportError(error: unknown): void {
  set(result, { tone: 'danger', text: sanitizeError(error) })
}

export function reportSuccess(text: string | null | undefined): void {
  set(result, text ? { tone: 'success', text } : null)
}
