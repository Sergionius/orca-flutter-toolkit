import { dirname } from 'node:path'
import type { OrcaAPI } from '../../orca-ambient.ts'
import { formatDart } from '../../adapters/flutter/format.ts'
import { dartCommand } from '../../sdk.ts'
import { sdkMode } from '../../session.ts'

type EditorSession = {
  reloadForSave(event: { workspaceId: string | null; path: string }): ((() => Promise<void>) & { fullRestart?: boolean; owner?: unknown }) | null
}

type SaveEvent = { workspaceId: string | null; path: string; text: string; [key: string]: unknown }

export function registerEditorSave(orca: OrcaAPI, session: EditorSession) {
  type Reload = Exclude<ReturnType<EditorSession['reloadForSave']>, null>
  const reloadTimers = new Map<string, { timer: NodeJS.Timeout; reload: Reload }>()
  orca.hooks.on('editor.save.before', async (event, next) => {
    const save = event as SaveEvent
    if (!save.path.endsWith('.dart')) return
    const reload = session.reloadForSave(save)
    let result
    if (await orca.settings.get('formatOnSave') === true) {
      const dir = dirname(save.path)
      const formatted = await formatDart(
        dartCommand(dir, await sdkMode(orca), (await orca.settings.get('flutterSdkPath') as string | undefined) ?? ''),
        save.text,
        dir
      )
      if (formatted !== null && formatted !== save.text) result = next({ ...save, text: formatted })
    }
    if (reload && await orca.settings.get('hotReloadOnSave') !== false) {
      const key = save.workspaceId as string
      const previous = reloadTimers.get(key)
      clearTimeout(previous?.timer)
      if (previous && previous.reload.owner === reload.owner && previous.reload.fullRestart) reload.fullRestart = true
      const timer = setTimeout(() => {
        reloadTimers.delete(key)
        reload().catch((error: unknown) => orca.log(String((error as Error)?.message ?? error)))
      }, 700)
      reloadTimers.set(key, { timer, reload })
    }
    return result
  })
  return () => {
    for (const { timer } of reloadTimers.values()) clearTimeout(timer)
    reloadTimers.clear()
  }
}
