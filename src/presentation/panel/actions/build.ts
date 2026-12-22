import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { activePackage, configuration } from '../state/workspace.ts'
import { build, session } from '../state/session.ts'
import { availableKinds, buildHistory, buildKind, buildOptions, releaseTarget, signing } from '../state/build.ts'

export function createBuildActions(rpc: PanelClient, workspaceId: () => string | null, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>, fail: (error: unknown) => void) {
  async function loadBuildOptions(): Promise<void> {
    const request = generation()
    try {
      const found = await rpc.request('flutter.buildOptions', {}, { timeoutMs: 30000 })
      if (request !== generation() || found.workspaceId !== workspaceId()) return
      set(buildOptions, found.targets); set(buildHistory, found.history)
      const kinds = availableKinds(found.targets)
      if (!kinds.includes(read(buildKind))) set(buildKind, kinds[0] ?? 'apk:debug')
    } catch (error) { if (request === generation()) fail(error) }
  }
  async function loadSigning(kind: string): Promise<void> {
    const target = releaseTarget(kind)
    if (!target || read(signing)[target]) return
    const request = generation()
    try {
      const found = await rpc.request('flutter.releaseChecks', { target, workspaceId: workspaceId() }, { timeoutMs: 30000 })
      if (request !== generation() || found.workspaceId !== workspaceId()) return
      set(signing, { ...read(signing), [target]: found })
    } catch (error) { if (request === generation()) fail(error) }
  }
  return {
    loadBuildOptions,
    loadSigning,
    startBuild: () => guarded(async () => { await rpc.request('flutter.build', { workspaceId: workspaceId(), packageName: read(activePackage), configuration: read(configuration), target: read(buildKind).split(':')[0], mode: read(buildKind).split(':')[1] }); return null }),
    cancelBuild: () => guarded(async () => { await rpc.request('flutter.cancelBuild', { workspaceId: workspaceId() }); return null }),
    openBuildDirectory: (target: string, mode: string) => guarded(async () => {
      const reply = await rpc.request('flutter.openBuildDirectory', { workspaceId: workspaceId(), packageName: read(activePackage), target, mode })
      return typeof reply === 'string' ? reply : reply.message
    }),
    locked: () => !!read(session) || !!read(build)?.state && ['building', 'cancelling'].includes(read(build)?.state ?? '')
  }
}
export type BuildActions = ReturnType<typeof createBuildActions>
