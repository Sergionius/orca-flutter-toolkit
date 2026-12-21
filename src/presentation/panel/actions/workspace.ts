import { set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { applySessionSnapshot, resetSessionState } from '../state/session.ts'
import { activePackage, packages, projectNames, resetWorkspaceState, workspace, requests } from '../state/workspace.ts'
import { result, fallback, pending } from '../state/operations.ts'

export function createWorkspaceActions(rpc: PanelClient) {
  return {
    current: () => workspace.get(),
    generation: () => requests.get(),
    async load(rescan = false, name?: string): Promise<void> {
      const request = requests.next(); resetWorkspaceState(); resetSessionState()
      set(pending, false); set(result, null); set(fallback, null)
      try {
        const data = name
          ? await rpc.request('flutter.selectPackage', { name, workspaceId: workspace.get() ?? '' })
          : await rpc.request('flutter.context', { rescan })
        if (!requests.current(request)) return
        workspace.set(data.workspaceId ?? null)
        set(packages, data.projects); set(projectNames, data.projectNames ?? {}); set(activePackage, data.packageName ?? null)
        applySessionSnapshot(data, workspace.get(), workspace.get)
      } catch (error) {
        if (!requests.current(request)) return
        set(packages, []); throw error
      }
    }
  }
}
