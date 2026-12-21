// @ts-nocheck
// Read-only SDK facts for the Tools tab: what runs and what FVM pins. Upgrades and doctor remain
// terminal commands the person runs themselves; nothing here updates a global SDK.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findFvmRoot } from './sdk.ts'

// `flutter --version --machine` prints a JSON object; warnings may precede it.
export function parseSdkVersion(stdout) {
  const text = String(stdout ?? '')
  const at = text.indexOf('{')
  if (at < 0) return null
  try {
    const raw = JSON.parse(text.slice(at))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const pick = (...keys) => {
      for (const key of keys) if (typeof raw[key] === 'string' && raw[key]) return raw[key]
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
export function fvmPin(dir) {
  const root = findFvmRoot(dir)
  if (!root) return { pinned: false, version: null, root: null }
  let version = null
  const files = [
    ['.fvmrc', ['flutter', 'flutterSdkVersion', 'version']],
    [join('.fvm', 'fvm_config.json'), ['flutterSdkVersion', 'flutter', 'version']]
  ]
  for (const [file, keys] of files) {
    try {
      const parsed = JSON.parse(readFileSync(join(root, file), 'utf8'))
      if (parsed && typeof parsed === 'object') {
        for (const key of keys) {
          if (typeof parsed[key] === 'string' && parsed[key]) {
            version = parsed[key].slice(0, 40)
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
