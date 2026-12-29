import { read, set } from 'orca'
import type { WidgetPickerSnapshot, WidgetTreeSnapshot } from '../../../contracts/devtools.ts'
import { widgetExpanded, widgetPicker, widgetSelected, widgetTree } from '../state/devtools.ts'
import { widgetGroupKeys } from '../state/devtools.ts'

type Rpc = { request(name: string, input: unknown, options?: { timeoutMs?: number }): Promise<any> }
export function createDevToolsActions(rpc: Rpc, generation: () => number, workspace: () => string | null, packageName: () => string | null, runId: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>, openFile: (file: string) => void) {
  const pickerContext = () => {
    const id = runId(); const workspaceId = workspace()
    return id && workspaceId ? { workspaceId, packageName: packageName(), runId: id } : null
  }
  return {
    startWidgetPicker: () => void guarded(async () => {
      const context = pickerContext()
      if (!context?.workspaceId) return 'No active Flutter run is available.'
      const request = generation()
      const previous = read(widgetPicker)
      // Give immediate guidance before the worker connects to the device.
      const connecting: WidgetPickerSnapshot = { context, generation: previous?.generation ?? 0, status: 'connecting', widget: null, error: null }
      set(widgetPicker, connecting)
      try {
        const snapshot = await rpc.request('flutter.widgetPicker.start', context, { timeoutMs: 120000 }) as WidgetPickerSnapshot
        const current = read(widgetPicker)
        if (request !== generation() || snapshot.context?.workspaceId !== workspace() || context.runId !== runId()) return null
        if (current === connecting || !current || current.generation < snapshot.generation || (current.generation === snapshot.generation && current.status === 'connecting')) set(widgetPicker, snapshot)
      } catch (error) {
        if (read(widgetPicker) === connecting) set(widgetPicker, previous)
        throw error
      }
      return null
    }),
    cancelWidgetPicker: () => void guarded(async () => {
      const context = pickerContext()
      if (context) set(widgetPicker, await rpc.request('flutter.widgetPicker.cancel', context, { timeoutMs: 120000 }) as WidgetPickerSnapshot)
    }),
    openFile,
    loadWidgetTree: () => void guarded(async () => {
      const request = generation(); const found = await rpc.request('flutter.widgetTree', { workspaceId: workspace() }, { timeoutMs: 60000 }) as WidgetTreeSnapshot
      if (request === generation() && found.workspaceId === workspace()) { set(widgetTree, found); set(widgetExpanded, found.root ? widgetGroupKeys(found.root) : []); set(widgetSelected, null) }
      return null
    })
  }
}
