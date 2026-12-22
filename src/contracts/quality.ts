export type SdkVersionData = {
  frameworkVersion: string | null
  channel: string | null
  dartSdkVersion: string | null
  devToolsVersion: string | null
  flutterRoot: string | null
}

export type FvmPinData = { pinned: boolean; version: string | null; root: string | null }
export type SdkInfoSnapshot = { workspaceId: string; sdk: SdkVersionData | null; fvm: FvmPinData }

export type ProjectSnapshot = { platforms: string[]; extensions: string[] }
export type SigningCheck = { platform: string; level: string; messages: string[] }
