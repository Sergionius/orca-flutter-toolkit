import { parseSdkVersion } from '../../domain/devices/sdk.ts'
import type { SdkPorts } from './ports.ts'

export function createSdkService(ports: SdkPorts) {
  return {
    async info() {
      const workspace = await ports.workspace()
      if (!workspace.path) throw new Error('Select a local Flutter project first.')
      return { workspaceId: workspace.id, sdk: parseSdkVersion(await ports.runVersion(workspace)), fvm: ports.fvmPin(workspace.path) }
    }
  }
}
