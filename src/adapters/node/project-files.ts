import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { packageRoots, parseExtensionName } from '../../run.ts'

export function projectInfo(root: string, requested: string[] = []) {
  if (!existsSync(join(root, 'pubspec.yaml'))) return { present: [], extensions: [] as string[] }
  const present = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  const extensions: string[] = []
  try {
    const dir = join(root, '.dart_tool')
    for (const packageRoot of packageRoots(readFileSync(join(dir, 'package_config.json'), 'utf8'), dir)) {
      try {
        const name = parseExtensionName(readFileSync(join(packageRoot, 'extension', 'devtools', 'config.yaml'), 'utf8'))
        if (name && !extensions.includes(name)) extensions.push(name)
      } catch { /* package has no DevTools extension */ }
    }
  } catch { /* pub get has not run */ }
  return { present, extensions: extensions.sort(), projectName: basename(root), requested }
}

const skipped = new Set(['node_modules', 'build', 'ios', 'android', 'macos', 'linux', 'windows', 'web', 'submodules'])
export function findProjectFolders(root: string, depth = 3): string[] {
  const found: string[] = []
  const walk = (dir: string, level: number) => {
    if (existsSync(join(dir, 'pubspec.yaml'))) found.push(dir)
    if (level >= depth) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !skipped.has(entry.name)) walk(join(dir, entry.name), level + 1)
    }
  }
  walk(root, 0)
  return found
}

export function isFlutterProject(dir: string): boolean {
  return /^\s+sdk:\s*flutter\s*$/m.test(readFileSync(join(dir, 'pubspec.yaml'), 'utf8'))
}
