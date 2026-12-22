import type { PluginRequestOptions } from 'orca'
import { assertCommandInput, assertCommandOutput } from '../../shared/command-validation.ts'
import type { CommandInput, CommandOutput, PanelCommandName } from '../../../contracts/commands.ts'

type PluginTransport = {
  request(name: string, input?: unknown, options?: PluginRequestOptions): Promise<unknown>
}

/** Typed, runtime-checked boundary for untrusted panel input and worker replies. */
export function createPanelClient(plugin: PluginTransport) {
  return {
    request<K extends PanelCommandName>(name: K, input: CommandInput<K>, options?: PluginRequestOptions): Promise<CommandOutput<K>> {
      assertCommandInput(name, input)
      return plugin.request(name, input, options).then((output) => {
        assertCommandOutput(name, output)
        return output
      })
    }
  }
}

export type PanelClient = ReturnType<typeof createPanelClient>
export type RequestState = {
  get(): number
  next(): number
  current(value: number): boolean
}