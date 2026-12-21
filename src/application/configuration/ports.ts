import type { ConfigurationEntry, LaunchDocumentUpdate } from '../../domain/configuration/document.ts'

export type ConfigurationWorkspace = { id: string; path: string | null }
export type ConfigurationFiles = {
  read(root: string, file?: 'launch.json' | 'tasks.json'): string | null
  preview(root: string, text: string | null, input: { originalName?: string | null; configuration?: unknown; remove?: boolean }): LaunchDocumentUpdate & { linked: boolean; linkTarget: string | null }
  write(root: string, text: string | null, result: LaunchDocumentUpdate): void
}
export type ConfigurationPreferences = {
  selected(id: string): string | null
  remember(id: string, configuration: string | null): Promise<void>
}
export type ConfigurationPorts = {
  workspace: { current(): Promise<ConfigurationWorkspace> }
  files: ConfigurationFiles
  preferences: ConfigurationPreferences
}
export type ConfigurationList = { workspaceId: string; configurations: ConfigurationEntry[]; selected: string | null; text: string | null }
