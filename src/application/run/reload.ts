import type { ManagedRun } from './ports.ts'

export function createReloadForSave(
  active: (workspaceId: string | null) => ManagedRun | null,
  isInside: (root: string, path: string) => boolean,
  refreshMode: (root: string, files: string[]) => 'reload' | 'restart' | null,
  input: { workspaceId: string | null; path: string }
): (() => Promise<void>) & { fullRestart?: boolean; owner?: unknown } | null {
  const run = active(input.workspaceId)
  if (!run || run.mode !== 'debug' || !isInside(run.root, input.path)) return null
  const refresh = async () => {
    if (active(input.workspaceId) === run && run.state === 'running') {
      await run.restart(refresh.fullRestart === true, 'save')
    }
  }
  refresh.fullRestart = refreshMode(run.root, [input.path]) === 'restart'
  refresh.owner = run
  return refresh
}
