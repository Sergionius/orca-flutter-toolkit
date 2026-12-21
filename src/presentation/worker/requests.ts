import type { OrcaAPI } from '../../orca-ambient.ts'
import { type CommandInput, type CommandName, type CommandOutput, type PanelCommandName } from '../../contracts/commands.ts'

type RecordInput = Record<string, unknown>
const record = (value: unknown): value is RecordInput => typeof value === 'object' && value !== null && !Array.isArray(value)
const optionalString = (value: unknown): boolean => value === undefined || value === null || typeof value === 'string'
const optionalBoolean = (value: unknown): boolean => value === undefined || typeof value === 'boolean'
const hasString = (value: RecordInput, key: string): boolean => typeof value[key] === 'string'

const inputChecks: Record<CommandName, (value: unknown) => boolean> = {
  'flutter.do': (v) => record(v) && hasString(v, 'id') && optionalString(v.workspaceId),
  'flutter.build': (v) => record(v) && hasString(v, 'workspaceId') && optionalString(v.packageName) && hasString(v, 'target') && hasString(v, 'mode') && (v.configuration === null || typeof v.configuration === 'string'),
  'flutter.cancelBuild': (v) => record(v) && optionalString(v.workspaceId),
  'flutter.buildOptions': (v) => record(v),
  'flutter.openBuildDirectory': (v) => record(v) && hasString(v, 'target') && hasString(v, 'mode') && optionalString(v.workspaceId) && optionalString(v.packageName),
  'flutter.localizations': (v) => record(v),
  'flutter.releaseChecks': (v) => record(v) && hasString(v, 'target') && optionalString(v.workspaceId),
  'flutter.tests': (v) => record(v),
  'flutter.startTests': (v) => record(v) && record(v.scope) && optionalString(v.workspaceId) && optionalString(v.packageName) && optionalBoolean(v.coverage) && (v.device === null || optionalString(v.device)),
  'flutter.cancelTests': (v) => record(v) && optionalString(v.workspaceId),
  'flutter.pubOutdated': (v) => record(v),
  'flutter.pub': (v) => record(v) && hasString(v, 'action') && (v.names === undefined || (Array.isArray(v.names) && v.names.every((n) => typeof n === 'string'))) && optionalBoolean(v.dev),
  'flutter.context': (v) => record(v) && optionalBoolean(v.rescan),
  'flutter.selectPackage': (v) => record(v) && hasString(v, 'name') && hasString(v, 'workspaceId'),
  'flutter.devices': (v) => record(v),
  'flutter.launchConfigurations': (v) => record(v),
  'flutter.selectConfiguration': (v) => record(v) && hasString(v, 'name') && optionalString(v.workspaceId),
  'flutter.writeLaunchConfiguration': (v) => record(v) && (v.configuration === null || record(v.configuration)) && optionalString(v.workspaceId) && optionalString(v.expected) && optionalString(v.originalName) && optionalBoolean(v.remove) && optionalBoolean(v.dryRun) && optionalBoolean(v.acceptReformat),
  'flutter.selectDevice': (v) => record(v) && hasString(v, 'id') && optionalString(v.workspaceId),
  'flutter.emulators': (v) => record(v),
  'flutter.androidImages': (v) => record(v),
  'flutter.prepareAvd': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.image) && optionalString(v.name),
  'flutter.launchEmulator': (v) => record(v) && hasString(v, 'id'),
  'flutter.setGps': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.id) && optionalString(v.preset),
  'flutter.deviceLogs': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.id),
  'flutter.widgetTree': (v) => record(v),
  'flutter.startLogStream': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.id),
  'flutter.stopLogStream': (v) => record(v) && optionalString(v.workspaceId),
  'flutter.sdkInfo': (v) => record(v),
  'flutter.openDevToolsPage': (v) => record(v) && optionalString(v.page),
  'flutter.project': (v) => record(v) && (v.platformTypes === undefined || (Array.isArray(v.platformTypes) && v.platformTypes.every((p) => typeof p === 'string'))),
  'flutter.enablePlatform': (v) => record(v) && optionalString(v.platform),
  'flutter.analyze': (v) => record(v),
  'flutter.openFile': (v) => record(v) && hasString(v, 'path')
}

export function assertCommandInput<K extends CommandName>(name: K, value: unknown): asserts value is CommandInput<K> {
  if (!inputChecks[name](value)) throw new Error(`Invalid input for ${name}`)
}

export function assertCommandOutput<K extends CommandName>(name: K, value: unknown): asserts value is CommandOutput<K> {
  if (['flutter.prepareAvd', 'flutter.openBuildDirectory', 'flutter.startLogStream', 'flutter.stopLogStream', 'flutter.pub'].includes(name) && typeof value === 'string') return
  if (!record(value)) throw new Error(`Invalid output for ${name}`)
}

/** Registers the worker's RPC surface at the host boundary. */
export function registerWorkerRequests(
  orca: OrcaAPI,
  session: any,
  actions: Record<string, () => unknown>,
  panelAction: (action: () => unknown) => Promise<{ message: string | null; externalUrl?: string }>
) {
  const panelHandle = <K extends PanelCommandName>(name: K, handler: (input: CommandInput<K>) => CommandOutput<K> | Promise<CommandOutput<K>>) => {
    orca.panels.handle(name, async (input) => {
      assertCommandInput(name, input)
      const output = await handler(input)
      assertCommandOutput(name, output)
      return output
    })
  }

  panelHandle('flutter.do', async (input) => {
    const { id, workspaceId } = (input ?? {}) as { id?: string; workspaceId?: string }
    if (workspaceId && session.snapshot().workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
    if (id === 'runDebug') return panelAction(() => session.startRun('runDebug'))
    if (!id || !Object.hasOwn(actions, id)) throw new Error(`Unknown Flutter command: ${String(id)}`)
    return panelAction(actions[id])
  })
  panelHandle('flutter.build', (input) => session.startBuild(input))
  panelHandle('flutter.cancelBuild', (input) => session.cancelBuild(input?.workspaceId))
  panelHandle('flutter.buildOptions', () => session.buildOptions())
  panelHandle('flutter.openBuildDirectory', (input) => session.openBuildDirectory(input))
  panelHandle('flutter.localizations', () => session.localizations())
  panelHandle('flutter.releaseChecks', (input) => session.releaseChecks(input?.target, input?.workspaceId))
  panelHandle('flutter.tests', () => session.tests())
  panelHandle('flutter.startTests', (input) => session.startTests(input))
  panelHandle('flutter.cancelTests', (input) => session.cancelTests(input?.workspaceId))
  panelHandle('flutter.pubOutdated', () => session.pubOutdated())
  panelHandle('flutter.pub', (input) => {
    const { action, ...rest } = input ?? {}
    return session.pub(action, rest)
  })
  panelHandle('flutter.context', (input) => session.context(input?.rescan === true))
  panelHandle('flutter.selectPackage', (input) => session.selectPackage(input?.name, input?.workspaceId))
  panelHandle('flutter.devices', async () => ({ devices: await session.devices(), ...session.snapshot() }))
  panelHandle('flutter.launchConfigurations', () => session.launchConfigurations())
  panelHandle('flutter.selectConfiguration', async (input) => ({ message: await session.selectConfiguration(input?.name, input?.workspaceId) }))
  panelHandle('flutter.writeLaunchConfiguration', (input) => session.writeLaunchConfiguration(input))
  panelHandle('flutter.selectDevice', async (input) => ({ message: await session.selectDevice(input?.id, input?.workspaceId) }))
  panelHandle('flutter.emulators', async () => ({ emulators: await session.emulators() }))
  panelHandle('flutter.androidImages', () => session.androidImages())
  panelHandle('flutter.prepareAvd', (input) => session.prepareAvd(input))
  panelHandle('flutter.launchEmulator', async (input) => ({ message: await session.launchEmulator(input?.id) }))
  panelHandle('flutter.setGps', async (input) => ({ message: await session.setGps(input) }))
  panelHandle('flutter.deviceLogs', (input) => session.deviceLogs(input))
  panelHandle('flutter.widgetTree', () => session.widgetTree())
  panelHandle('flutter.startLogStream', (input) => session.startLogStream(input))
  panelHandle('flutter.stopLogStream', (input) => session.stopLogStream(input?.workspaceId))
  panelHandle('flutter.sdkInfo', () => session.sdkInfo())
  panelHandle('flutter.openDevToolsPage', (input) => panelAction(() => session.openDevToolsPage({ page: input?.page })))
  panelHandle('flutter.project', (input) => session.project(input?.platformTypes))
  panelHandle('flutter.enablePlatform', async (input) => ({ message: await session.enablePlatform(input?.platform) }))
  panelHandle('flutter.analyze', () => session.analyze())
  panelHandle('flutter.openFile', async (input) => ({ message: await session.openFile(input?.path) }))
}
