import { createHash } from 'node:crypto'
import { watch as watchFiles } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { classifyRefreshPaths, type RefreshCategory } from '../../domain/run/refresh-policy.ts'

export type ChangeFingerprint = { size: number; mtimeMs: number; hash: string }
export type PackageSnapshot = ReadonlyMap<string, ChangeFingerprint>
export type ChangeTrackerOptions = {
  concurrency?: number
  maxFiles?: number
  signal?: AbortSignal
}
export type ChangeSet = {
  created: string[]
  changed: string[]
  deleted: string[]
  paths: string[]
  category: RefreshCategory
  reliable: boolean
  diagnostics: string[]
}
export type SnapshotResult = { snapshot: PackageSnapshot; reliable: boolean; diagnostics: string[] }

const excluded = new Set(['.git', '.dart_tool', 'build', 'node_modules', 'Pods', 'vendor', 'submodules', 'target', 'dist', 'DerivedData', 'coverage', '.gradle', '.idea', 'tmp', 'temp', '.cache'])
const watchedRoots = new Set(['lib', 'assets', 'config', 'l10n', 'locales', 'i18n', 'android', 'ios', 'macos', 'linux', 'windows', 'web'])
const maxFileBytes = 32 * 1024 * 1024

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('File snapshot cancelled.', { cause: signal.reason })
}

function configuredAssetRoots(yaml: string): string[] {
  const roots: string[] = []
  let inAssets = false
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\s*assets\s*:\s*$/.test(line)) { inAssets = true; continue }
    if (inAssets && /^\S/.test(line)) break
    if (!inAssets) continue
    const match = /^\s*-\s*([^#]+?)(?:\s+#.*)?\s*$/.exec(line)
    if (!match) continue
    const value = match[1].trim().replace(/^['"]|['"]$/g, '')
    const parts = value.replace(/\/$/, '').split('/')
    if (value && !/[:\\]/.test(value) && parts.every(part => part && !part.startsWith('.') && !excluded.has(part))) roots.push(parts.join('/'))
  }
  return roots
}

async function collectFiles(root: string, options: ChangeTrackerOptions, diagnostics: string[]): Promise<string[]> {
  const signal = options.signal
  const maxFiles = options.maxFiles ?? 10_000
  const result = new Set<string>(['pubspec.yaml', 'pubspec.lock'])
  const roots = new Set<string>(watchedRoots)
  try {
    if (!(await lstat(join(root, 'pubspec.yaml'))).isFile()) throw new Error('Invalid pubspec')
    for (const assetRoot of configuredAssetRoots(await readFile(join(root, 'pubspec.yaml'), 'utf8'))) roots.add(assetRoot)
  } catch { diagnostics.push('Cannot read pubspec.yaml') }

  const visit = async (directory: string, relativeDirectory: string, isPackageRoot = false): Promise<void> => {
    throwIfAborted(signal)
    let entries
    try { entries = await readdir(directory, { withFileTypes: true }) } catch { diagnostics.push('Cannot read a package directory'); return }
    for (const entry of entries) {
      throwIfAborted(signal)
      if (result.size >= maxFiles) { diagnostics.push('Package file limit reached'); return }
      if (entry.name === '.' || entry.name === '..' || excluded.has(entry.name)) continue
      const path = join(directory, entry.name)
      const relativePath = relative(root, path).split('\\').join('/')
      if (entry.isSymbolicLink() || /^(?:key\.properties|local\.properties|\.env(?:\..*)?)$|\.(?:jks|keystore|p12|pfx|pem|key)$/i.test(entry.name)) continue
      if (entry.isDirectory()) {
        if (!isPackageRoot && entry.name !== relativeDirectory.split('/')[0] && await lstat(join(path, 'pubspec.yaml')).then(() => true, () => false)) continue
        await visit(path, relativePath, false)
      } else if (entry.isFile()) {
        try {
          const stat = await lstat(path)
          if (stat.size <= maxFileBytes) result.add(relativePath)
        } catch { /* file disappeared */ }
      }
    }
  }

  for (const directory of roots) {
    throwIfAborted(signal)
    const path = join(root, directory)
    try {
      let parent = root
      for (const part of directory.split('/').slice(0, -1)) {
        parent = join(parent, part)
        if (!(await lstat(parent)).isDirectory()) throw new Error('Invalid asset directory')
      }
      const stat = await lstat(path)
      if (stat.isDirectory() && !stat.isSymbolicLink()) await visit(path, directory)
      else if (stat.isFile()) result.add(directory.replaceAll('\\', '/'))
    } catch (error) {
      if (signal?.aborted) throw error
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') diagnostics.push('Cannot inspect a package directory')
    }
  }
  return [...result].sort()
}

export async function snapshotPackageFilesDetailed(root: string, options: ChangeTrackerOptions = {}): Promise<SnapshotResult> {
  const diagnostics: string[] = []
  const paths = await collectFiles(root, options, diagnostics)
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, paths.length || 1))
  const snapshot = new Map<string, ChangeFingerprint>()
  let next = 0
  const worker = async () => {
    while (true) {
      throwIfAborted(options.signal)
      const index = next++
      if (index >= paths.length) return
      const path = paths[index]
      try {
        const absolute = join(root, path)
        const stat = await lstat(absolute)
        if (!stat.isFile() || stat.size > maxFileBytes) continue
        const content = await readFile(absolute)
        throwIfAborted(options.signal)
        snapshot.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, hash: createHash('sha256').update(content).digest('hex') })
      } catch (error) {
        if (options.signal?.aborted) throw error
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') diagnostics.push(`${path}: ${error instanceof Error ? error.message : 'unreadable file'}`)
        // A concurrent delete is represented by its absence in the next snapshot.
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  return { snapshot, reliable: diagnostics.length === 0, diagnostics }
}

export async function snapshotPackageFiles(root: string, options: ChangeTrackerOptions = {}): Promise<PackageSnapshot> {
  return (await snapshotPackageFilesDetailed(root, options)).snapshot
}

export function diffPackageSnapshots(previous: PackageSnapshot, current: PackageSnapshot, diagnostics: readonly string[] = []): ChangeSet {
  const created: string[] = []
  const changed: string[] = []
  const deleted: string[] = []
  for (const [path, fingerprint] of current) {
    const old = previous.get(path)
    if (!old) created.push(path)
    else if (old.hash !== fingerprint.hash) changed.push(path)
  }
  for (const path of previous.keys()) if (!current.has(path)) deleted.push(path)
  const paths = [...created, ...changed, ...deleted].sort()
  return { created: created.sort(), changed: changed.sort(), deleted: deleted.sort(), paths, category: classifyRefreshPaths(paths), reliable: diagnostics.length === 0, diagnostics: [...diagnostics] }
}

export function watchPackageFiles(root: string, listener: (path: string) => void, signal?: AbortSignal): () => void {
  let watcher: ReturnType<typeof watchFiles> | undefined
  try {
    watcher = watchFiles(root, { persistent: false, recursive: process.platform === 'darwin' || process.platform === 'win32' }, (_event, filename) => {
      if (typeof filename === 'string' && filename) listener(filename.replaceAll('\\', '/'))
      else listener('')
    })
  } catch { return () => {} }
  const close = () => watcher?.close()
  signal?.addEventListener('abort', close, { once: true })
  return close
}

export function createChangeTracker(root: string, options: Omit<ChangeTrackerOptions, 'signal'> = {}) {
  return {
    snapshot: (signal?: AbortSignal) => snapshotPackageFiles(root, { ...options, signal }),
    inspect: (signal?: AbortSignal) => snapshotPackageFilesDetailed(root, { ...options, signal }),
    diff: diffPackageSnapshots,
    watch: (listener: (path: string) => void, signal?: AbortSignal) => watchPackageFiles(root, listener, signal)
  }
}
