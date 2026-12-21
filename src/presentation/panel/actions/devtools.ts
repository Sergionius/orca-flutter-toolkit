import { set } from 'orca'
import type { WidgetTreeSnapshot } from '../../../contracts/devtools.ts'
import { widgetExpanded, widgetSelected, widgetTree } from '../state/devtools.ts'
import { widgetGroupKeys } from '../state/devtools.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createDevToolsActions(rpc: Rpc, generation: () => number, workspace: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>) {
  return {
    loadWidgetTree: () => void guarded(async () => {
      const request = generation(); const found = await rpc.request('flutter.widgetTree', { workspaceId: workspace() }, { timeoutMs: 60000 }) as WidgetTreeSnapshot
      if (request === generation() && found.workspaceId === workspace()) { set(widgetTree, found); set(widgetExpanded, found.root ? widgetGroupKeys(found.root) : []); set(widgetSelected, null) }
      return null
    })
  }
}
