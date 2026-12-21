import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'

const skip = new Set(['node_modules', 'build', 'Pods', 'vendor', 'submodules', 'target', 'dist', 'DerivedData'])

type DirEntry = import('node:fs').Dirent

// Keep relative paths as stable values; display the package's own name instead of ".".
export async function flutterProjectNames(root: string, paths: string[]): Promise<Record<string, string>> {
  const labels = await Promise.all(paths.map(async (path): Promise<[string, string]> => {
    let name: string | null = null
    try {
      const file = join(root, path, 'pubspec.yaml')
      if ((await lstat(file)).size < 1024 * 1024) {
        const yaml = await readFile(file, 'utf8')
        const value = /^name\s*:\s*([^\r\n#]+)/m.exec(yaml)?.[1]?.trim().replace(/^['"]|['"]$/g, '')
        if (/^[a-z][a-z0-9_]*$/.test(value ?? '')) name = value ?? null
      }
    } catch { /* a package may have disappeared since discovery */ }
    return [path, name ?? (path === '.' ? basename(root) : path)]
  }))
  return Object.fromEntries(labels)
}

// A Dart-only package also has a pubspec. Look for an SDK dependency, not an SDK version constraint.
export async function flutterProjects(root: string | null | undefined): Promise<string[]> {
  if (!root) return []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  const apps: string[] = []
  const packages: string[] = []
  for (const { dir, depth } of queue) {
    let entries: DirEntry[]
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { continue }
    if (entries.some((e) => e.isFile() && e.name === 'pubspec.yaml')) {
      try {
        const file = join(dir, 'pubspec.yaml')
        if ((await lstat(file)).size < 1024 * 1024) {
          const yaml = await readFile(file, 'utf8')
          if (/^(?:[ \t]+sdk\s*:\s*['"]?flutter['"]?\s*(?:#.*)?|[ \t]+flutter\s*:\s*\{\s*sdk\s*:\s*['"]?flutter['"]?\s*\}\s*(?:#.*)?)$/m.test(yaml)) {
            const app = await lstat(join(dir, 'lib/main.dart')).catch(() => null)
            ;(app?.isFile() ? apps : packages).push(relative(root, dir) || '.')
          }
        }
      } catch { /* unreadable or removed during discovery */ }
    }
    if (depth >= 4) continue
    for (const entry of entries) {
      if (queue.length >= 500) break
      if (!entry.isDirectory() || entry.name.startsWith('.') || skip.has(entry.name)) continue
      queue.push({ dir: join(dir, entry.name), depth: depth + 1 })
    }
  }
  return [...apps, ...packages].slice(0, 100)
}
