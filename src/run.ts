// Pure helpers for `flutter run`, `flutter devices`, `flutter emulators` and `dart analyze`.
// No Orca or process access, so they are unit tested.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDevices, validDeviceId, type Device as FlutterDevice } from './domain/devices/devices.ts'
import { parseEmulators, type Emulator as EmulatorInfo } from './domain/devices/emulators.ts'
import { enablablePlatforms, platformTypeOf, PLATFORMS } from './domain/devices/platforms.ts'
export { parseDevices, validDeviceId, parseEmulators, platformTypeOf, enablablePlatforms, PLATFORMS }
export type { FlutterDevice, EmulatorInfo }
export { isInside, parseAnalyze, type AnalyzeProblem } from './domain/projects/analysis.ts'

export { DEVTOOLS_PAGES, type DevToolsPage } from './domain/devtools/pages.ts'

// A DevTools extension of a package lives in `extension/devtools/config.yaml` and has a `name:` key.
export function parseExtensionName(yaml: string): string | null {
  const match = /^name:\s*["']?([A-Za-z0-9_-]+)["']?\s*$/m.exec(yaml)
  return match ? match[1] : null
}

// Package roots from `.dart_tool/package_config.json`. rootUri is relative to that file or a file: URI.
export function packageRoots(configJson: string, configDir: string): string[] {
  const roots: string[] = []
  const parsed: unknown = JSON.parse(configJson)
  const packages =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? ((parsed as Record<string, unknown>).packages as unknown)
      : null
  for (const pkg of (Array.isArray(packages) ? packages : []) as Array<Record<string, unknown>>) {
    if (typeof pkg.rootUri !== 'string') continue
    try {
      roots.push(pkg.rootUri.startsWith('file:') ? fileURLToPath(pkg.rootUri) : resolve(configDir, decodeURI(pkg.rootUri)))
    } catch {
      // skip a malformed uri
    }
  }
  return roots
}
