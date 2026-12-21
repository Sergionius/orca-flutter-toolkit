import { type CommandInput, type CommandName, type CommandOutput } from '../../contracts/commands.ts'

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
