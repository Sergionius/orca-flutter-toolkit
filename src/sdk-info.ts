// Read-only SDK facts for the Tools tab: what runs and what FVM pins. Upgrades and doctor remain
// terminal commands the person runs themselves; nothing here updates a global SDK.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findFvmRoot } from './sdk.ts'

export type SdkVersionInfo = {
  frameworkVersion: string | null
  channel: string | null
  dartSdkVersion: string | null
  devToolsVersion: string | null
  flutterRoot: string | null
}

export type FvmPin = { pinned: boolean; version: string | null; root: string | null }

// `flutter --version --machine` prints a JSON object; warnings may precede it.
export function parseSdkVersion(stdout: unknown): SdkVersionInfo | null {
  const text = String(stdout ?? '')
  const at = text.indexOf('{')
  if (at < 0) return null
  try {
    const raw: unknown = JSON.parse(text.slice(at))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const record = raw as Record<string, unknown>
    const pick = (...keys: string[]): string | null => {
      for (const key of keys) {
        const value = record[key]
        if (typeof value === 'string' && value) return value
      }
      return null
    }
    return {
      frameworkVersion: pick('frameworkVersion', 'flutterVersion'),
      channel: pick('channel'),
      dartSdkVersion: pick('dartSdkVersion'),
      devToolsVersion: pick('devToolsVersion'),
      flutterRoot: pick('flutterRoot')
    }
  } catch {
    return null
  }
}

// The FVM pin the project inherits (.fvmrc, or the legacy .fvm/fvm_config.json).
export function fvmPin(dir: string): FvmPin {
  const root = findFvmRoot(dir)
  if (!root) return { pinned: false, version: null, root: null }
  let version: string | null = null
  const files: Array<[string, string[]]> = [
    ['.fvmrc', ['flutter', 'flutterSdkVersion', 'version']],
    [join('.fvm', 'fvm_config.json'), ['flutterSdkVersion', 'flutter', 'version']]
  ]
  for (const [file, keys] of files) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(root, file), 'utf8'))
      if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>
        for (const key of keys) {
          const value = record[key]
          if (typeof value === 'string' && value) {
            version = value.slice(0, 40)
            break
          }
        }
      }
    } catch {
      // unreadable or missing: the pin still counts, only the version stays unknown
    }
    if (version) break
  }
  return { pinned: true, version, root }
}
