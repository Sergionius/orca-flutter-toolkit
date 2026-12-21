import type { DebugSession } from '../../domain/devtools/debug-session.ts'

type DebugSessionRun = {
  root: string
  mode: string
  deviceId: string | null
  title: string
  appId: string | null
  done: boolean
  vmServiceUri?: string
  vmServiceUriSource?: string
}

export type DebugSessionsPorts = {
  currentRun: (workspaceId: string) => DebugSessionRun | null
  vmServiceUri: (uri: string) => string | null
}

export function createDebugSessions(ports: DebugSessionsPorts) {
  return (workspaceId: string | null): DebugSession[] => {
    if (!workspaceId) return []
    const run = ports.currentRun(workspaceId)
    if (!run || run.done || !run.appId) return []
    return [{
      id: run.appId,
      name: run.title,
      vmServiceUri: run.vmServiceUri ? (ports.vmServiceUri(run.vmServiceUri) ?? undefined) : undefined,
      vmServiceUriSource: run.vmServiceUriSource ?? run.vmServiceUri ?? undefined,
      flutterMode: run.mode,
      flutterDeviceId: run.deviceId,
      debuggerType: 'Flutter',
      projectRootPath: run.root
    }]
  }
}
