import type { OrcaAPI } from '../../orca-ambient.ts'

type EditorSession = {
  reloadForSave(event: { workspaceId: string | null; path: string }): ((() => Promise<void>) & { fullRestart?: boolean; owner?: unknown }) | null
}

type SaveEvent = { workspaceId: string | null; path: string; text: string; [key: string]: unknown }

export function registerEditorSave(orca: OrcaAPI, session: EditorSession, dependencies: {
  formatDart: (dart: string, text: string, cwd: string) => Promise<string | null>
  directoryOf: (path: string) => string
  dartCommand: (dir: string | null, mode?: string, path?: string) => string
  sdkMode: () => Promise<string>
  sdkPath: () => Promise<string>
}) {
  type Reload = Exclude<ReturnType<EditorSession['reloadForSave']>, null>
  const reloadTimers = new Map<string, { timer: NodeJS.Timeout; reload: Reload }>()
  orca.hooks.on('editor.save.before', async (event, next) => {
    const save = event as SaveEvent
    if (!save.path.endsWith('.dart')) return
    const reload = session.reloadForSave(save)
    let result
    if (await orca.settings.get('formatOnSave') === true) {
      const dir = dependencies.directoryOf(save.path)
      const formatted = await dependencies.formatDart(
        dependencies.dartCommand(dir, await dependencies.sdkMode(), await dependencies.sdkPath()),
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
