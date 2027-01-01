import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { OrcaAPI } from '../../orca-ambient.ts'

export function logEditorMarker(workspaceId: string, packageName: string | null): string {
  return createHash('sha256').update(JSON.stringify([workspaceId, packageName])).digest('hex')
}

// The document identifies a view, not a log export. Never overwrite an existing file.
export async function prepareLogEditor(root: string, packagePath: string, marker: string, view: 'logs' | 'compare' = 'logs') {
  const base = await realpath(root)
  const folder = await realpath(packagePath)
  const path = relative(base, folder)
  if (isAbsolute(path) || path.split(sep)[0] === '..') throw new Error('Package is outside this workspace.')
  const dir = join(folder, '.dart_tool')
  await mkdir(dir, { recursive: true })
  if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a local .dart_tool directory.')
  const file = join(dir, view === 'compare' ? `Figma Compare-${marker.slice(0, 8)}.fluttercompare` : `Flutter Logs-${marker.slice(0, 8)}.flutterlogs`)
  try { await writeFile(file, marker, { flag: 'wx', mode: 0o600 }) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const info = await lstat(file)
    if (!info.isFile() || info.size !== marker.length || await readFile(file, 'utf8') !== marker) throw new Error('Unexpected Flutter Logs marker file.')
  }
  return { file, relativePath: relative(base, file) }
}

export async function openEditorFile(orca: OrcaAPI, workspaceId: string, absolute: string, relativePath: string): Promise<void> {
  try { await orca.host.call('editor.open', { workspaceId, path: absolute }) }
  catch { await orca.host.call('editor.open', { workspaceId, path: relativePath }) }
}
