import { buildTargets } from '../../domain/build/targets.ts'
import { rememberBuild } from '../../domain/build/history.ts'
import type { BuildHistoryEntry, BuildSnapshot } from '../../contracts/build.ts'
import type { ActivityCoordinator } from '../session/activity.ts'
import type {
  ActiveBuild,
  BuildDirectoryPort,
  BuildExecutionPort,
  BuildHistoryPort,
  BuildPreparationPort,
  BuildRequest,
  BuildWorkspacePort
} from './ports.ts'

export type BuildService = {
  options(): Promise<{ workspaceId: string; targets: ReturnType<typeof buildTargets>; history: BuildHistoryEntry[] }>
  start(input: BuildRequest): Promise<BuildSnapshot>
  cancel(workspaceId: string | undefined): BuildSnapshot
  snapshot(workspaceId: string | null): BuildSnapshot | null
  openDirectory(input: { workspaceId?: string; packageName?: string; target?: string; mode?: string }): Promise<string>
  dispose(): void
}

export function createBuildService(deps: {
  workspace: BuildWorkspacePort
  prepare: BuildPreparationPort
  execute: BuildExecutionPort
  history: BuildHistoryPort
  directory: BuildDirectoryPort
  activities: ActivityCoordinator
  platform: string
  onChange: () => void
}): BuildService {
  const active = new Map<string, ActiveBuild>()
  const building = (id: string) => {
    const state = active.get(id)?.state
    return state === 'building' || state === 'cancelling'
  }

  async function options() {
    const workspace = await deps.workspace.current()
    const history = await deps.history.load(workspace.id)
    const packageName = deps.workspace.packageName(workspace.id)
    return { workspaceId: workspace.id, targets: buildTargets(deps.platform), history: history.filter((entry) => entry.packageName === packageName) }
  }

  async function start(input: BuildRequest) {
    const reservation = deps.activities.reserve(input.workspaceId, 'build')
    try {
      const workspace = await deps.workspace.current()
      const packageName = deps.workspace.packageName(workspace.id)
      const configuration = deps.workspace.configuration(workspace.id)
      if (!workspace.path || !packageName || workspace.id !== input.workspaceId || packageName !== input.packageName || configuration !== input.configuration) {
        throw new Error('Project or configuration changed. Refresh and try again.')
      }
      if (building(workspace.id)) throw new Error('Stop the current run or build first.')
      if (deps.activities.current(workspace.id)?.kind === 'run') throw new Error('Stop the current run or build first.')
      const launch = configuration === null
        ? { args: [] }
        : deps.workspace.launchConfigurations({ ...workspace, path: workspace.path }).find((item) => item.name === configuration)
      if (!launch) throw new Error('Select an existing launch configuration.')
      const plan = deps.prepare.prepare({ workspace: { ...workspace, path: workspace.path }, configuration: launch, target: input.target, mode: input.mode })
      const build = deps.execute.start(plan, () => {
        if (active.get(workspace.id) === build) deps.onChange()
      })
      active.set(workspace.id, build)
      const builtPackage = packageName
      void build.finished.then(async (result) => {
        try {
          const history = await deps.history.load(workspace.id)
          const next = rememberBuild(history, {
            target: result.target,
            mode: result.mode,
            at: Date.now(),
            state: result.state,
            packageName: builtPackage,
            configuration,
            directory: result.directory
          }, Date.now())
          await deps.history.save(workspace.id, next)
          if (active.get(workspace.id) === build) deps.onChange()
        } finally {
          reservation.release()
        }
      }, () => reservation.release())
      build.start()
      return build.snapshot()
    } catch (error) {
      reservation.release()
      throw error
    }
  }

  function cancel(workspaceId: string | undefined) {
    if (!workspaceId || !building(workspaceId)) throw new Error('No active build in this workspace.')
    deps.activities.setPhase(workspaceId, 'cancelling')
    const build = active.get(workspaceId)!
    build.cancel()
    return build.snapshot()
  }

  function snapshot(workspaceId: string | null) {
    return workspaceId ? active.get(workspaceId)?.snapshot() ?? null : null
  }

  async function openDirectory(input: { workspaceId?: string; packageName?: string; target?: string; mode?: string }) {
    const workspace = await deps.workspace.current()
    const packageName = deps.workspace.packageName(workspace.id)
    if (!workspace.path || workspace.id !== input.workspaceId || packageName !== input.packageName) throw new Error('Project changed. Refresh build history.')
    const history = await deps.history.load(workspace.id)
    const entry = history.find((item) => item.packageName === input.packageName && item.target === input.target && item.mode === input.mode && item.state === 'success')
    if (!entry) throw new Error('No verified build directory for this artifact.')
    if (!await deps.workspace.isCurrent(workspace.id)) throw new Error('Workspace changed. Try again.')
    return deps.directory.open({ workspace: { ...workspace, path: workspace.path }, entry })
  }

  return {
    options,
    start,
    cancel,
    snapshot,
    openDirectory,
    dispose() {
      for (const build of active.values()) build.cancel()
    }
  }
}
