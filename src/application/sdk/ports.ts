import type { FvmPinData, SdkVersionData } from '../../contracts/quality.ts'
export type SdkVersionInfo = SdkVersionData

export type SdkWorkspace = { id: string; path: string | null; flutter: string }
export type SdkPorts = {
  workspace: () => Promise<SdkWorkspace>
  runVersion: (workspace: SdkWorkspace) => Promise<string>
  fvmPin: (path: string) => FvmPinData
}
export type SdkInfo = { workspaceId: string; sdk: SdkVersionInfo | null; fvm: unknown }
