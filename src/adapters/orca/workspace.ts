import type { OrcaAPI } from '../../orca-ambient.ts'
import { dartCommand, flutterCommand, SDK_MODES } from '../flutter/sdk.ts'
import { createSdkSettingsAdapter } from './settings.ts'
import type { WorkspaceContext, WorkspaceHost } from '../../application/session/ports.ts'

type HostWorkspace = { id: string; hostId: string | null; path: string | null }

export function createOrcaWorkspaceHost(orca: OrcaAPI): WorkspaceHost {
  const settings = createSdkSettingsAdapter(orca)
  const list = async (): Promise<HostWorkspace[]> => {
    const result = await orca.host.call('workspace.list', {})
    return (result?.workspaces ?? []) as HostWorkspace[]
  }
  const contextFor = async (id: string): Promise<WorkspaceContext> => {
    const workspaces = await list()
    const ws = workspaces.find((item) => item.id === id)
    // Missing (deleted) workspaces and workspaces without a local path resolve to no path.
    const path = !ws?.hostId || ws.hostId === 'local' ? (ws?.path ?? null) : null
    const configuredMode = await settings.sdkMode()
    const mode = SDK_MODES.includes(String(configuredMode)) ? String(configuredMode) : 'auto'
    const sdkPath = await settings.sdkPath()
    return { id, path, mode, sdkPath, flutter: flutterCommand(path, mode, sdkPath), dart: dartCommand(path, mode, sdkPath) }
  }
  return {
    async context() {
      return await orca.host.call('workspace.readContext', {})
    },
    list,
    contextFor
  }
}
