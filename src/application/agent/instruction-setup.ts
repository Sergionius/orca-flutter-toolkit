import type { InstructionFile, InstructionFilesPort, InstructionPreview, InstructionSelection, InstructionSetup, InstructionTarget } from './ports.ts'

function selected(selection: InstructionSelection): InstructionFile[] {
  const result: InstructionFile[] = []
  if (selection.agents) result.push('AGENTS.md')
  if (selection.claude) result.push('CLAUDE.md')
  if (!result.length) throw new Error('Select at least one instruction file.')
  return result
}

export function createInstructionSetup(files: InstructionFilesPort): InstructionSetup {
  return {
    preview: (target: InstructionTarget, selection: InstructionSelection) => files.preview({ ...target, location: target.location ?? 'workspace' }, selected(selection)),
    apply: (preview) => files.apply(preview),
    remove: (target: InstructionTarget, selection: InstructionSelection, expected?: InstructionPreview) => files.remove({ ...target, location: target.location ?? 'workspace' }, selected(selection), expected)
  }
}
