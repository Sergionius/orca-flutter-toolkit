import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findFvmRoot, parseSdkVersion } from './adapters/flutter/sdk.ts'
import type { FvmPinData, SdkVersionData } from './contracts/quality.ts'
export type SdkVersionInfo = SdkVersionData
export type FvmPin = FvmPinData
export { parseSdkVersion }

export function fvmPin(dir: string): FvmPin {
  const root = findFvmRoot(dir)
  if (!root) return { pinned: false, version: null, root: null }
  let version: string | null = null
  for (const [file, keys] of [['.fvmrc', ['flutter', 'flutterSdkVersion', 'version']], [join('.fvm', 'fvm_config.json'), ['flutterSdkVersion', 'flutter', 'version']]] as Array<[string, string[]]>) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(root, file), 'utf8'))
      if (parsed && typeof parsed === 'object') {
        for (const key of keys) {
          const value = (parsed as Record<string, unknown>)[key]
          if (typeof value === 'string' && value) { version = value.slice(0, 40); break }
        }
      }
    } catch { /* a broken pin remains a pin */ }
    if (version) break
  }
  return { pinned: true, version, root }
}
