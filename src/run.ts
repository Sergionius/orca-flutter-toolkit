// Pure helpers for `flutter run`, `flutter devices`, `flutter emulators` and `dart analyze`.
// No Orca or process access, so they are unit tested.
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDevices, validDeviceId, type Device as FlutterDevice } from './domain/devices/devices.ts'
import { parseEmulators, type Emulator as EmulatorInfo } from './domain/devices/emulators.ts'
import { enablablePlatforms, platformTypeOf, PLATFORMS } from './domain/devices/platforms.ts'
export { parseDevices, validDeviceId, parseEmulators, platformTypeOf, enablablePlatforms, PLATFORMS }
export type { FlutterDevice, EmulatorInfo }

// `dart analyze --format=machine`: SEVERITY|TYPE|CODE|FILE|LINE|COL|LENGTH|MESSAGE, with \\ and \| escaped.
function splitMachineLine(line: string): string[] {
  const cells = ['']
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) cells[cells.length - 1] += line[++i]
    else if (line[i] === '|') cells.push('')
    else cells[cells.length - 1] += line[i]
  }
  return cells
}

export type AnalyzeProblem = {
  severity: string
  code: string
  file: string
  line: number
  column: number
  message: string
}

export function parseAnalyze(stdout: string, limit = 200): AnalyzeProblem[] {
  const problems: AnalyzeProblem[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const c = splitMachineLine(line)
    if (c.length < 8 || !/^(ERROR|WARNING|INFO)$/.test(c[0])) continue
    problems.push({
      severity: c[0].toLowerCase(),
      code: c[2],
      file: c[3],
      line: Number(c[4]),
      column: Number(c[5]),
      message: c.slice(7).join('|')
    })
    if (problems.length >= limit) break
  }
  return problems
}

// The panel sends file paths, so the worker only opens files inside the workspace.
export function isInside(root: string, file: string): boolean {
  const rel = relative(resolve(root), resolve(file))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export type DevToolsPage = { id: string; title: string; icon: string }

// DevTools pages, in the order of the Dart-Code sidebar. `id` is the DevTools route.
export const DEVTOOLS_PAGES: DevToolsPage[] = [
  { id: 'inspector', title: 'Flutter Inspector', icon: 'search' },
  { id: 'performance', title: 'Performance', icon: 'activity' },
  { id: 'cpu-profiler', title: 'CPU Profiler', icon: 'gauge' },
  { id: 'memory', title: 'Memory', icon: 'database' },
  { id: 'network', title: 'Network', icon: 'globe' },
  { id: 'logging', title: 'Logging', icon: 'file-text' },
  { id: 'app-size', title: 'App Size', icon: 'package' },
  { id: 'deep-links', title: 'Deep Links', icon: 'link' },
  { id: 'dtd', title: 'DTD Tools', icon: 'settings' }
]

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
