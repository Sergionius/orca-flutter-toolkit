import { configuredDevice } from '../../domain/configuration/launch.ts'
import { launchConfigurations, type ConfigurationEntry } from '../../domain/configuration/document.ts'
import type { ConfigurationList, ConfigurationPorts } from './ports.ts'

export function createConfigurationService(ports: ConfigurationPorts) {
  const listFor = (workspace: { path: string | null }): ConfigurationEntry[] => {
    if (!workspace.path) return []
    try {
      const launch = ports.files.read(workspace.path, 'launch.json')
      const tasks = ports.files.read(workspace.path, 'tasks.json')
      return launchConfigurations(launch, tasks)
    } catch (error) { throw new Error(`Invalid .vscode/launch.json or tasks.json: ${(error as Error).message}`) }
  }
  const configurations = async (): Promise<ConfigurationList> => {
    const ws = await ports.workspace.current(); const list = listFor(ws); const selected = ports.preferences.selected(ws.id)
    return { workspaceId: ws.id, configurations: list.map((c) => ({ ...c, deviceId: configuredDevice(c) ?? null, flutterMode: c.flutterMode ?? null, request: c.request ?? null, cwd: c.cwd ?? null, preLaunchTask: c.preLaunchTask ?? null, toolArgs: Array.isArray(c.toolArgs) ? c.toolArgs : [], env: c.env && typeof c.env === 'object' ? Object.fromEntries(Object.entries(c.env).map(([key, value]) => [key, String(value)])) : {} })), selected: list.some((c) => c.name === selected) ? selected : null, text: ws.path ? ports.files.read(ws.path, 'launch.json') : null }
  }
  const selectConfiguration = async (name: string, expectedId?: string): Promise<string> => {
    const ws = await ports.workspace.current(); if (expectedId && expectedId !== ws.id) throw new Error('Workspace changed. Select the configuration again.')
    if (!name) { await ports.preferences.remember(ws.id, null); return 'Default configuration' }
    const found = listFor(ws).find((c) => c.name === name); if (!found) throw new Error(`Launch configuration not found: ${name}`)
    await ports.preferences.remember(ws.id, found.name); return `Configuration: ${found.name}${found.preCommand ? ` (runs \`${found.preCommand}\` before flutter run)` : ''}`
  }
  const writeLaunchConfiguration = async (input: { workspaceId?: string; expected?: string | null; originalName?: string | null; configuration: unknown; remove?: boolean; dryRun?: boolean; acceptReformat?: boolean }) => {
    const ws = await ports.workspace.current(); if (!ws.path) throw new Error('Select a local Flutter project first.'); if (input?.workspaceId !== ws.id) throw new Error('Workspace changed. Try again.')
    const current = ports.files.read(ws.path, 'launch.json'); if ((input.expected ?? null) !== current) throw new Error('.vscode/launch.json changed on disk. Reopen the editor to see the current file.')
    let result: ReturnType<typeof ports.files.preview>; try { result = ports.files.preview(ws.path, current, { originalName: input.originalName ?? null, configuration: input.configuration ?? null, remove: input.remove === true }) } catch (error) { throw new Error(`Invalid launch configuration: ${(error as Error).message}`) }
    if (input.dryRun === true) return { text: result.text, jsonc: result.jsonc, created: result.created, count: result.count, linked: result.linked, linkTarget: result.linkTarget }
    if (result.jsonc && input.acceptReformat !== true) throw new Error('launch.json has comments or trailing commas. Show the changes, then write to remove them.')
    ports.files.write(ws.path, current, result)
    if (input.remove === true) { if (ports.preferences.selected(ws.id) === input.originalName) await ports.preferences.remember(ws.id, null); return { message: `Removed ${input.originalName} from launch.json`, ...await configurations() } }
    const name = (input.configuration as { name: string }).name.trim(); await ports.preferences.remember(ws.id, name); return { message: `Saved ${name} to launch.json`, ...await configurations() }
  }
  return { configurations, listFor, selectConfiguration, writeLaunchConfiguration }
}
export type ConfigurationService = ReturnType<typeof createConfigurationService>
