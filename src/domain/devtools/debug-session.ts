export type DebugSession = {
  id: string
  name: string
  vmServiceUri?: string
  vmServiceUriSource?: string
  flutterMode: string
  flutterDeviceId: string | null
  debuggerType: 'Flutter'
  projectRootPath: string
}

export type DebugSessionEvent =
  | { kind: 'debugSessionStarted'; debugSession: DebugSession }
  | { kind: 'debugSessionChanged'; debugSession: DebugSession }
  | { kind: 'debugSessionStopped'; debugSessionId: string }

export function debugSessionTransition(previous: DebugSession | undefined, current: DebugSession | undefined): DebugSessionEvent | null {
  if (!current && !previous) return null
  if (current && !previous) return { kind: 'debugSessionStarted', debugSession: current }
  if (!current && previous) return { kind: 'debugSessionStopped', debugSessionId: previous.id }
  return { kind: 'debugSessionChanged', debugSession: current as DebugSession }
}

export type DebugSessionPayload = Omit<DebugSession, 'vmServiceUriSource'>

export function debugSessionPayload(session: DebugSession): DebugSessionPayload {
  const { vmServiceUriSource: _source, ...payload } = session
  return payload
}
