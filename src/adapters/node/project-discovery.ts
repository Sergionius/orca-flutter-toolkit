import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'

const skip = new Set(['node_modules', 'build', 'Pods', 'vendor', 'submodules', 'target', 'dist', 'DerivedData'])
type DirEntry = import('node:fs').Dirent

export async function discoverFlutterProjects(root: string): Promise<string[]> {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  const apps: string[] = []
  const packages: string[] = []
  for (const { dir, depth } of queue) {
    let entries: DirEntry[]
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { continue }
    if (entries.some((entry) => entry.isFile() && entry.name === 'pubspec.yaml')) {
      try {
        const file = join(dir, 'pubspec.yaml')
        if ((await lstat(file)).size < 1024 * 1024) {
          const yaml = await readFile(file, 'utf8')
          if (/^(?:[ \t]+sdk\s*:\s*['"]?flutter['"]?\s*(?:#.*)?|[ \t]+flutter\s*:\s*\{\s*sdk:\s*['"]?flutter['"]?\s*\}\s*(?:#.*)?)$/m.test(yaml)) {
            const app = await lstat(join(dir, 'lib/main.dart')).catch(() => null)
            ;(app?.isFile() ? apps : packages).push(relative(root, dir) || '.')
          }
        }
      } catch { /* package disappeared or is unreadable */ }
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

export async function discoverProjectNames(root: string, paths: string[]): Promise<Record<string, string>> {
  const labels = await Promise.all(paths.map(async (path): Promise<[string, string]> => {
    let name: string | null = null
    try {
      const file = join(root, path, 'pubspec.yaml')
      if ((await lstat(file)).size < 1024 * 1024) {
        const yaml = await readFile(file, 'utf8')
        const value = /^name\s*:\s*([^\r\n#]+)/m.exec(yaml)?.[1]?.trim().replace(/^['"]|['"]$/g, '')
        if (/^[a-z][a-z0-9_]*$/.test(value ?? '')) name = value ?? null
      }
    } catch { /* package disappeared during discovery */ }
    return [path, name ?? (path === '.' ? basename(root) : path)]
  }))
  return Object.fromEntries(labels)
}

export async function discoverProjects(root: string): Promise<{ found: string[]; names: Record<string, string> }> {
  const found = await discoverFlutterProjects(root)
  return { found, names: await discoverProjectNames(root, found) }
}
