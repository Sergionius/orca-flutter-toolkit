import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { updateLaunchDocument, type LaunchDocumentUpdate } from '../../domain/configuration/document.ts'

export type LaunchFilePreview = LaunchDocumentUpdate & { linked: boolean; linkTarget: string | null }
export type LaunchFiles = ReturnType<typeof createLaunchFiles>

export function createLaunchFiles(processId = process.pid) {
  const fileFor = (root: string) => join(root, '.vscode', 'launch.json')
  const assertInside = (root: string, target: string) => {
    const rel = relative(resolve(root), resolve(target))
    const existingTarget = (() => { try { return realpathSync(target) } catch { return null } })()
    if (!existingTarget && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) throw new Error('Launch configuration must stay inside the workspace')
    const canonicalTarget = existingTarget ?? join(realpathSync(root), rel)
    const canonicalRel = relative(realpathSync(root), canonicalTarget)
    if (canonicalRel === '..' || canonicalRel.startsWith(`..${sep}`) || isAbsolute(canonicalRel)) throw new Error('Launch configuration must stay inside the workspace')
  }
  const assertFileLocation = (root: string, file = fileFor(root)) => {
    try { assertInside(root, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  }
  const read = (root: string, file = 'launch.json'): string | null => {
    try { assertFileLocation(root, join(root, '.vscode', file)); return readFileSync(join(root, '.vscode', file), 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  }
  const preview = (root: string, text: string | null, input: Parameters<typeof updateLaunchDocument>[1]): LaunchFilePreview => {
    const result = updateLaunchDocument(text, input); const file = fileFor(root); assertFileLocation(root, file); const linked = text !== null && lstatSync(file).isSymbolicLink()
    return { ...result, linked, linkTarget: linked ? realpathSync(file) : null }
  }
  const write = (root: string, text: string, result: LaunchDocumentUpdate): void => {
    const file = fileFor(root); const target = text === null ? file : realpathSync(file); assertInside(root, target); mkdirSync(dirname(target), { recursive: true }); const temporary = `${target}.${processId}.tmp`
    try { writeFileSync(temporary, result.text, { mode: 0o644 }); if (text !== null) chmodSync(temporary, statSync(target).mode & 0o777); renameSync(temporary, target) } catch (error) { rmSync(temporary, { force: true }); throw error }
  }
  return { fileFor, read, preview, write }
}
