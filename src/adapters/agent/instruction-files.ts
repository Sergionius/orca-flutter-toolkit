import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { analyzeInstructions, previewInstructions, removeManagedBlock } from '../../domain/agent/instructions.ts'
import type { InstructionFile, InstructionFileStatus, InstructionFilesPort, InstructionPreview, InstructionTarget, InstructionApplyResult } from '../../application/agent/ports.ts'

const files = new Set<InstructionFile>(['AGENTS.md', 'CLAUDE.md'])

function revision(content: string | null): string {
  return createHash('sha256').update(content ?? '<missing>').digest('hex')
}

async function readText(path: string): Promise<{ content: string | null; mode: number | null }> {
  try {
    const info = await lstat(path)
    if (info.isSymbolicLink()) throw new Error(`Refusing to edit symbolic link: ${path}`)
    if (!info.isFile()) throw new Error(`Refusing to edit non-regular instruction file: ${path}`)
    return { content: await readFile(path, 'utf8'), mode: info.mode }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Refusing to edit')) throw error
    return { content: null, mode: null }
  }
}

function targetRoot(target: InstructionTarget): string {
  const workspace = resolve(target.workspaceRoot)
  const candidate = target.location === 'package' ? target.packageRoot : workspace
  if (!candidate) throw new Error('A Flutter package is required for package instructions.')
  const root = resolve(candidate)
  const within = relative(workspace, root)
  if (within.startsWith('..') || isAbsolute(within)) throw new Error('Instruction target must belong to the selected workspace.')
  return root
}

function targetPath(target: InstructionTarget, file: InstructionFile): string {
  if (!files.has(file)) throw new Error('Unsupported instruction file.')
  return join(targetRoot(target), basename(file))
}

async function ensureNotSymlink(path: string): Promise<void> {
  try {
    const info = await lstat(path)
    if (info.isSymbolicLink()) throw new Error(`Refusing to edit symbolic link: ${path}`)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Refusing to edit')) throw error
  }
}

async function atomicWrite(path: string, content: string, mode: number | null): Promise<void> {
  await ensureNotSymlink(path)
  const directory = dirname(path)
  const temporaryDirectory = await mkdtemp(join(directory, `.flutter-toolkit-instructions-${randomUUID()}-`))
  const temporary = join(temporaryDirectory, basename(path))
  try {
    await writeFile(temporary, content, { encoding: 'utf8', mode: mode ?? 0o644 })
    if (mode !== null) await chmod(temporary, mode)
    await rename(temporary, path)
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

export function createInstructionFiles(): InstructionFilesPort {
  async function preview(target: InstructionTarget, selected: readonly InstructionFile[]): Promise<InstructionPreview> {
    const location = target.location ?? 'workspace'
    const statuses: InstructionFileStatus[] = []
    for (const file of selected) {
      const path = targetPath({ ...target, location }, file)
      const { content } = await readText(path)
      const currentRevision = revision(content)
      const result = previewInstructions(file, content, currentRevision)
      statuses.push({ file, path, state: result.status, revision: currentRevision, preview: result.nextContent, nextContent: result.nextContent })
    }
    return { target: location, paths: statuses.map((item) => item.path), files: statuses }
  }

  async function apply(input: InstructionPreview): Promise<InstructionApplyResult> {
    const applied: string[] = []
    const rejected: string[] = []
    const refreshRequired: string[] = []
    for (const item of input.files) {
      if (item.nextContent === null || item.state === 'modified' || item.state === 'corrupt') { rejected.push(item.path); continue }
      const current = await readText(item.path)
      if (revision(current.content) !== item.revision) { rejected.push(item.path); refreshRequired.push(item.path); continue }
      try {
        await atomicWrite(item.path, item.nextContent, current.mode)
        applied.push(item.path)
      } catch { rejected.push(item.path) }
    }
    return { applied, rejected, refreshRequired }
  }

  async function remove(target: InstructionTarget, selected: readonly InstructionFile[], expected?: InstructionPreview): Promise<InstructionApplyResult> {
    const applied: string[] = []
    const rejected: string[] = []
    const refreshRequired: string[] = []
    const location = target.location ?? 'workspace'
    for (const file of selected) {
      const path = targetPath({ ...target, location }, file)
      const current = await readText(path)
      if (expected && expected.files.find(item => item.path === path)?.revision !== revision(current.content)) {
        rejected.push(path); refreshRequired.push(path); continue
      }
      if (current.content === null) continue
      const result = removeManagedBlock(file, current.content, revision(current.content))
      if (!result.removable) { rejected.push(path); continue }
      try {
        if (result.deleteFile) {
          await ensureNotSymlink(path)
          await rm(path)
        } else {
          await atomicWrite(path, result.nextContent, current.mode)
        }
        applied.push(path)
      } catch { rejected.push(path) }
    }
    return { applied, rejected, refreshRequired }
  }

  return { preview, apply, remove }
}
