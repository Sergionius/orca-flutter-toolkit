import { parseOutdated, pubPlan, type PubInput } from '../../domain/quality/pub.ts'
import type { QualityPackages, QualityPorts } from './ports.ts'

export function createPackagesService(ports: QualityPorts) {
  return {
    async outdated(): Promise<QualityPackages> {
      const workspace = await ports.workspace()
      if (!workspace.path) throw new Error('Select a local Flutter project first.')
      const stdout = await ports.runFlutter(workspace, ['pub', 'outdated', '--json'])
      return { workspaceId: workspace.id, packages: parseOutdated(stdout) }
    },
    async command(action: string, input: PubInput) {
      const workspace = await ports.workspace()
      return ports.terminal(pubPlan(action, input), workspace)
    }
  }
}
