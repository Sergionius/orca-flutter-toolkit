import type { PanelClient } from '../shared/requests.ts'
import type { ConfigEditorState } from '../configuration/state.ts'
import type { LaunchConfiguration } from '../../../contracts/configuration.ts'
import { configurationFromForm } from '../configuration/form.ts'

export function createConfigurationActions(rpc: PanelClient, workspaceId: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>, applyListing: (listing: unknown) => void) {
  const request = (state: ConfigEditorState, dryRun: boolean) => rpc.request('flutter.writeLaunchConfiguration', {
    workspaceId: workspaceId(), expected: state.expected, originalName: state.originalName,
    ...(state.removing ? { remove: true, configuration: null } : { configuration: configurationFromForm(state.form) }),
    dryRun, acceptReformat: !dryRun
  }, { timeoutMs: 30000 })
  return {
    request,
    save: (state: ConfigEditorState) => guarded(async () => {
      const result = await request(state, false)
      applyListing(result)
      return (result as { message: string }).message
    }),
    preview: (state: ConfigEditorState) => guarded(async () => { await request(state, true); return null })
  }
}

export type ConfigurationActions = ReturnType<typeof createConfigurationActions>
