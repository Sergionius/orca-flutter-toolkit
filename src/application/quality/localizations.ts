import type { QualityLocalizations, QualityPorts } from './ports.ts'

export function createLocalizationsService(ports: QualityPorts) {
  return {
    async audit(): Promise<QualityLocalizations> {
      const workspace = await ports.workspace()
      const packageName = ports.packageName()
      if (!workspace.path || !packageName) throw new Error('Select a local Flutter package first.')
      return { workspaceId: workspace.id, packageName, ...ports.localizations(workspace.path) }
    }
  }
}
