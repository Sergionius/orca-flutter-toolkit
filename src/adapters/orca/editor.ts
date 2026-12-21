import type { OrcaAPI } from '../../orca-ambient.ts'

export async function openEditorFile(orca: OrcaAPI, workspaceId: string, absolute: string, relativePath: string): Promise<void> {
  try { await orca.host.call('editor.open', { workspaceId, path: absolute }) }
  catch { await orca.host.call('editor.open', { workspaceId, path: relativePath }) }
}
