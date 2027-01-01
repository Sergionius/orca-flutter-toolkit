import { atom, set } from 'orca'
import type { SessionSnapshot } from '../../../contracts/session.ts'

export const status = atom('idle')
export const progress = atom('')
export const runError = atom('')
export const logLines = atom<string[]>([])
export const logHistory = atom<SessionSnapshot['logHistory']>(null)
export const diagnostics = atom<SessionSnapshot['diagnostics']>(null)
export const mode = atom('')
export const build = atom<SessionSnapshot['build']>(null)
export const canRerun = atom(false)
export const session = atom<SessionSnapshot['session']>(null)
export const logStream = atom<NonNullable<SessionSnapshot['logStream']> | null>(null)

export function applySessionSnapshot(snapshot: SessionSnapshot, workspaceId: string | null, currentWorkspaceId: () => string | null): boolean {
  if (snapshot.workspaceId !== workspaceId || snapshot.workspaceId !== currentWorkspaceId()) return false
  set(status, snapshot.state)
  set(progress, snapshot.progress ?? '')
  set(runError, snapshot.error ?? '')
  set(logLines, snapshot.logs ?? [])
  set(logHistory, snapshot.logHistory ?? null)
  set(diagnostics, snapshot.diagnostics ?? null)
  set(canRerun, snapshot.canRerun === true)
  set(session, snapshot.session ?? null)
  set(build, snapshot.build ?? null)
  set(logStream, snapshot.logStream ?? null)
  return true
}

export function resetSessionState(): void {
  set(status, 'idle'); set(progress, ''); set(runError, ''); set(logLines, []); set(logHistory, null); set(diagnostics, null)
  set(build, null); set(canRerun, false); set(session, null); set(logStream, null)
}
