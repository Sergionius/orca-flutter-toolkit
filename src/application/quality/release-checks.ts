import type { QualityPorts, QualityReleaseChecks } from './ports.ts'

export function createReleaseChecksService(ports: QualityPorts) {
  return {
    async check(target: string, expectedId?: string): Promise<QualityReleaseChecks> {
      const workspace = await ports.workspace()
      if (expectedId && expectedId !== workspace.id) throw new Error('Workspace changed. Check again.')
      return { workspaceId: workspace.id, target, checks: workspace.path ? ports.releaseChecks(workspace.path, target) : [] }
    }
  }
}
