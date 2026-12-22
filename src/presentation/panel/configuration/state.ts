import { atom, set } from 'orca'
import type { ConfigurationPreview, LaunchConfiguration } from '../../../contracts/configuration.ts'
import type { ConfigForm } from '../../../domain/configuration/form.ts'

export type ConfigPreview = ConfigurationPreview
export type ConfigEditorState = {
  id: number
  generation: number
  revision: number
  originalName: string | null
  form: ConfigForm
  expected: string | null
  preview: ConfigPreview | null
  removing: boolean
  pending: 'preview' | 'save' | null
}

export const editing = atom<ConfigEditorState | null>(null)
export const launchText = atom<string | null>(null)
let nextEditorId = 0

export function resetConfigurationState(): void {
  set(editing, null)
  set(launchText, null)
}

export function openConfigurationEditor(originalName: string | null, entry: LaunchConfiguration | null, formFromEntry: (entry: LaunchConfiguration | null) => ConfigForm, expected: string | null, generation = 0): void {
  set(editing, { id: ++nextEditorId, generation, revision: 0, originalName, form: formFromEntry(entry), expected, preview: null, removing: false, pending: null })
}
