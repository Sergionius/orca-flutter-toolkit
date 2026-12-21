import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { editing, type ConfigEditorState } from '../configuration/state.ts'
import type { ConfigurationPreview, ConfigurationWriteResult, LaunchConfiguration } from '../../../contracts/configuration.ts'
import { configuration, configs, workspace } from '../state/workspace.ts'
import { launchText } from '../configuration/state.ts'
import { configurationFromForm } from '../../../domain/configuration/form.ts'

type LaunchListing = { workspaceId?: string; configurations?: LaunchConfiguration[]; selected?: string | null; text?: string | null }
export type ConfigurationActionResult<T> =
  | { status: 'success'; value: T }
  | { status: 'error' }
  | { status: 'stale' }

function isPreview(value: ConfigurationWriteResult): value is ConfigurationPreview {
  return 'jsonc' in value && 'created' in value && 'count' in value && typeof value.text === 'string' && typeof value.jsonc === 'boolean' && typeof value.created === 'boolean' && typeof value.count === 'number'
}

function isListing(value: ConfigurationWriteResult): value is LaunchListing & { message: string | null } {
  return !isPreview(value) && Array.isArray(value.configurations) && Object.hasOwn(value, 'selected') && typeof value.text === 'string' && Object.hasOwn(value, 'message')
}

export function createConfigurationActions(rpc: PanelClient, workspaceId: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>, generation: () => number, fail?: (error: unknown) => void, succeed?: (message: string | null) => void) {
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
  const request = (state: ConfigEditorState, dryRun: boolean): Promise<ConfigurationWriteResult> => rpc.request('flutter.writeLaunchConfiguration', {
    workspaceId: workspaceId(), expected: state.expected, originalName: state.originalName,
    ...(state.removing ? { remove: true, configuration: null } : { configuration: configurationFromForm(state.form) }),
    dryRun, acceptReformat: !dryRun
  }, { timeoutMs: 30000 })
  const isCurrent = (state: ConfigEditorState, requestGeneration = state.generation): boolean => {
    const current = read(editing)
    return requestGeneration === generation() && state.generation === requestGeneration && current?.id === state.id && current.revision === state.revision
  }
  const execute = async <T>(state: ConfigEditorState, work: () => Promise<T>): Promise<ConfigurationActionResult<T>> => {
    const requestGeneration = generation()
    try {
      const value = await work()
      return isCurrent(state, requestGeneration) ? { status: 'success', value } : { status: 'stale' }
    } catch (error) {
      if (isCurrent(state, requestGeneration)) { if (fail) fail(error); else throw error; return { status: 'error' } }
      return { status: 'stale' }
    }
  }
  return {
    refresh,
    applyListing,
    select: (name: string) => guarded(async () => {
      const message = (await rpc.request('flutter.selectConfiguration', { name, workspaceId: workspaceId() }, { timeoutMs: 30000 })).message
      void refresh(); return message
    }),
    request,
    save: async (state: ConfigEditorState): Promise<ConfigurationActionResult<string | null>> => {
      const result = await execute(state, () => request(state, false))
      if (result.status !== 'success') return result
      if (!isListing(result.value)) {
        if (fail) fail(new Error('Invalid configuration save result'))
        return { status: 'error' }
      }
      applyListing(result.value)
      succeed?.(result.value.message)
      return { status: 'success', value: result.value.message }
    },
    preview: async (state: ConfigEditorState): Promise<ConfigurationActionResult<ConfigurationPreview>> => {
      const result = await execute(state, () => request(state, true))
      if (result.status !== 'success') return result
      if (!isPreview(result.value)) {
        if (fail) fail(new Error('Invalid configuration preview result'))
        return { status: 'error' }
      }
      return { status: 'success', value: result.value }
    }
  }
}

export type ConfigurationActions = ReturnType<typeof createConfigurationActions>
