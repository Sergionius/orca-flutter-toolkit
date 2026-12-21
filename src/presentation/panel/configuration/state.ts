import { atom, set } from 'orca'
import type { LaunchConfiguration } from '../../../contracts/configuration.ts'
import type { ConfigForm } from '../../../domain/configuration/form.ts'

export type ConfigPreview = { text: string; jsonc: boolean; created: boolean; count: number; linked?: boolean; linkTarget?: string | null }
export type ConfigEditorState = {
  originalName: string | null
  form: ConfigForm
  expected: string | null
  preview: ConfigPreview | null
  removing: boolean
}

export const editing = atom<ConfigEditorState | null>(null)
export const launchText = atom<string | null>(null)

export function resetConfigurationState(): void {
  set(editing, null)
  set(launchText, null)
}

export function openConfigurationEditor(originalName: string | null, entry: LaunchConfiguration | null, formFromEntry: (entry: LaunchConfiguration | null) => ConfigForm, expected: string | null): void {
  set(editing, { originalName, form: formFromEntry(entry), expected, preview: null, removing: false })
}
