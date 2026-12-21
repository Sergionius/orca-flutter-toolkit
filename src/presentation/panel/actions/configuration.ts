import { set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import type { ConfigEditorState } from '../configuration/state.ts'
import type { LaunchConfiguration } from '../../../contracts/configuration.ts'
import { configuration, configs, workspace } from '../state/workspace.ts'
import { launchText } from '../configuration/state.ts'
import { configurationFromForm } from '../../../domain/configuration/form.ts'

type LaunchListing = { workspaceId?: string; configurations?: LaunchConfiguration[]; selected?: string | null; text?: string | null }

export function createConfigurationActions(rpc: PanelClient, workspaceId: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>, generation: () => number, fail?: (error: unknown) => void) {
  const applyListing = (found: LaunchListing): void => {
    if (found.workspaceId && found.workspaceId !== workspaceId()) return
    set(configs, found.configurations ?? []); set(configuration, found.selected ?? null); set(launchText, found.text ?? null)
  }
  const refresh = async (): Promise<void> => {
    const request = generation()
    try {
      const found = await rpc.request('flutter.launchConfigurations', {}, { timeoutMs: 30000 }) as LaunchListing
      if (request === generation()) applyListing(found)
    } catch (error) { if (request === generation()) { if (fail) fail(error); else throw error } }
  }
  const request = (state: ConfigEditorState, dryRun: boolean) => rpc.request('flutter.writeLaunchConfiguration', {
    workspaceId: workspaceId(), expected: state.expected, originalName: state.originalName,
    ...(state.removing ? { remove: true, configuration: null } : { configuration: configurationFromForm(state.form) }),
    dryRun, acceptReformat: !dryRun
  }, { timeoutMs: 30000 })
  return {
    refresh,
    applyListing,
    select: (name: string) => guarded(async () => {
      const message = (await rpc.request('flutter.selectConfiguration', { name, workspaceId: workspaceId() }, { timeoutMs: 30000 })).message
      void refresh(); return message
    }),
    request,
    save: (state: ConfigEditorState) => guarded(async () => { const result = await request(state, false); applyListing(result); return (result as { message: string }).message }),
    preview: (state: ConfigEditorState) => guarded(async () => { await request(state, true); return null })
  }
}

export type ConfigurationActions = ReturnType<typeof createConfigurationActions>
