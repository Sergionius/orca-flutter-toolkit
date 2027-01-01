import type { CommandInput, CommandName, CommandOutput } from '../../contracts/commands.ts'

type RecordInput = Record<string, unknown>

const MAX_FEEDBACK_ANNOTATIONS = 50
const MAX_FEEDBACK_COMMENT_LENGTH = 4000
const record = (value: unknown): value is RecordInput => typeof value === 'object' && value !== null && !Array.isArray(value)
const optionalString = (value: unknown): boolean => value === undefined || value === null || typeof value === 'string'
const optionalBoolean = (value: unknown): boolean => value === undefined || typeof value === 'boolean'
const hasString = (value: RecordInput, key: string): boolean => typeof value[key] === 'string'
const setupRequest = (value: unknown, apply = false): boolean => {
  if (!record(value) || typeof value.cli !== 'boolean' || typeof value.agents !== 'boolean' || typeof value.claude !== 'boolean' || !['workspace', 'package'].includes(String(value.location))) return false
  if (!optionalBoolean(value.remove) || optionalString(value.workspaceId) === false || optionalString(value.packageName) === false) return false
  return !apply || hasString(value, 'previewId')
}
const setupInstructionState = (value: unknown): boolean => record(value) && ['AGENTS.md', 'CLAUDE.md'].includes(String(value.file)) && (typeof value.path === 'string' || value.path === null) && ['missing', 'current', 'outdated', 'modified', 'corrupt', 'not selected'].includes(String(value.state)) && (typeof value.revision === 'string' || value.revision === null) && (typeof value.preview === 'string' || value.preview === null)
const setupState = (value: unknown): boolean => {
  if (!record(value) || !hasString(value, 'workspaceId') || !optionalString(value.packageName) || !record(value.cli) || !setupInstructionState(value.agents) || !setupInstructionState(value.claude)) return false
  return ['workspace', 'package'].includes(String(value.location)) && typeof value.partial === 'boolean' && ['absent', 'installed', 'manual', 'outdated', 'damaged', 'conflict', 'node-unavailable', 'unsupported'].includes(String(value.cli.state))
}
const setupPreview = (value: unknown): boolean => {
  if (!record(value) || !hasString(value, 'id') || !hasString(value, 'workspaceId') || !optionalString(value.packageName) || !record(value.request) || !setupRequest(value.request)) return false
  if (value.cli !== null && (!record(value.cli) || !hasString(value.cli, 'state') || !hasString(value.cli, 'expectedVersion'))) return false
  if (value.instruction !== null && (!record(value.instruction) || !['workspace', 'package'].includes(String(value.instruction.target)) || !Array.isArray(value.instruction.paths) || !Array.isArray(value.instruction.files))) return false
  return true
}
const setupResult = (value: unknown): boolean => {
  if (!record(value) || !hasString(value, 'workspaceId') || !optionalString(value.packageName) || (value.cli !== null && !record(value.cli)) || (value.instructions !== null && !record(value.instructions))) return false
  const instructions = value.instructions as RecordInput | null
  return !instructions || ['applied', 'rejected', 'refreshRequired'].every((key) => Array.isArray(instructions[key]) && instructions[key].every((item) => typeof item === 'string'))
}
const widgetPickerContext = (value: unknown): boolean => {
  if (!record(value) || typeof value.workspaceId !== 'string' || value.workspaceId.length === 0 || (typeof value.packageName !== 'string' && value.packageName !== null) || typeof value.runId !== 'string') return false
  return value.runId.length > 0 && value.runId.length <= 512
}
const widgetSource = (value: unknown): boolean => {
  if (!record(value) || typeof value.file !== 'string' || value.file.startsWith('/') || value.file.split('/').includes('..')) return false
  return (value.line === null || (Number.isInteger(value.line) && typeof value.line === 'number' && value.line >= 1)) && (value.column === null || (Number.isInteger(value.column) && typeof value.column === 'number' && value.column >= 1))
}
const widgetFeedbackAgents = (value: unknown): boolean => record(value) && typeof value.workspaceId === 'string' && value.workspaceId.length > 0 && value.workspaceId.length <= 512
const widgetFeedbackAgentSnapshot = (value: unknown): boolean => {
  if (!record(value) || (typeof value.workspaceId !== 'string' && value.workspaceId !== null) || !Number.isInteger(value.generation) || !['ready', 'unavailable'].includes(String(value.status)) || (value.error !== null && typeof value.error !== 'string') || !Array.isArray(value.agents) || value.agents.length > 50) return false
  return value.agents.every((agent: unknown) => record(agent) && typeof agent.id === 'string' && agent.id.length > 0 && agent.id.length <= 512 && typeof agent.label === 'string' && agent.label.length > 0 && agent.label.length <= 200 && ['Pi', 'Codex', 'Claude Code'].includes(String(agent.agent)) && ['working', 'blocked', 'waiting', 'done'].includes(String(agent.state)) && (agent.sessionId === null || typeof agent.sessionId === 'string') && typeof agent.canSend === 'boolean')
}
const widgetFeedbackAnnotations = (value: RecordInput): boolean => {
  if (!Array.isArray(value.annotations) || value.annotations.length < 1 || value.annotations.length > MAX_FEEDBACK_ANNOTATIONS) return false
  return value.annotations.every((item: unknown) => record(item) && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 512 && ['change', 'question'].includes(String(item.intent)) && typeof item.widgetName === 'string' && item.widgetName.length <= 200 && Array.isArray(item.widgetPath) && item.widgetPath.length <= 100 && item.widgetPath.every((part) => typeof part === 'string' && part.length <= 200) && typeof item.comment === 'string' && item.comment.length > 0 && item.comment.length <= MAX_FEEDBACK_COMMENT_LENGTH && (item.source === null || widgetSource(item.source)))
}
const widgetFeedbackCopy = (value: unknown): boolean => record(value) && widgetPickerContext(value) && widgetFeedbackAnnotations(value)
const widgetFeedbackSend = (value: unknown): boolean => record(value) && widgetPickerContext(value) && typeof value.agentId === 'string' && value.agentId.length > 0 && value.agentId.length <= 512 && widgetFeedbackAnnotations(value)
const widgetPickerSnapshot = (value: unknown): boolean => {
  if (!record(value) || !['idle', 'connecting', 'waiting', 'loading', 'selected', 'error'].includes(String(value.status)) || !Number.isInteger(value.generation) || (value.context !== null && !widgetPickerContext(value.context)) || (value.error !== null && typeof value.error !== 'string')) return false
  if (value.widget === null) return true
  if (!record(value.widget) || typeof value.widget.name !== 'string' || value.widget.name.length > 200 || (value.widget.source !== null && !widgetSource(value.widget.source)) || !Array.isArray(value.widget.parents) || value.widget.parents.length > 100) return false
  return value.widget.parents.every((parent: unknown) => record(parent) && typeof parent.name === 'string' && parent.name.length <= 200 && (parent.source === null || widgetSource(parent.source)))
}

const runLogInput = (value: unknown, copy = false): boolean => {
  if (!record(value) || !hasString(value, 'workspaceId') || !hasString(value, 'runId') || (value.packageName !== null && !optionalString(value.packageName))) return false
  if (value.limit !== undefined && (typeof value.limit !== 'number' || !Number.isInteger(value.limit) || value.limit < 1 || value.limit > 100)) return false
  for (const key of ['beforeId', 'afterId', 'fromId', 'toId']) if (value[key] !== undefined && (!Number.isInteger(value[key]) || (value[key] as number) < (key === 'afterId' ? 0 : 1))) return false
  if (copy && (typeof value.fromId !== 'number' || typeof value.toId !== 'number' || value.fromId > value.toId)) return false
  if (value.filter !== undefined) {
    if (!record(value.filter)) return false
    if (value.filter.level !== undefined && !['info', 'warning', 'error'].includes(String(value.filter.level))) return false
    for (const key of ['text']) if (value.filter[key] !== undefined && typeof value.filter[key] !== 'string') return false
    for (const key of ['since', 'until']) if (value.filter[key] !== undefined && (!Number.isFinite(value.filter[key]) || (value.filter[key] as number) < 0)) return false
  }
  return true
}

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
  'flutter.widgetPicker.start': widgetPickerContext,
  'flutter.widgetPicker.cancel': widgetPickerContext,
  'flutter.widgetPicker.state': widgetPickerContext,
  'flutter.widgetFeedback.copy': widgetFeedbackCopy,
  'flutter.widgetFeedback.send': widgetFeedbackSend,
  'flutter.widgetFeedback.agents': widgetFeedbackAgents,
  'flutter.startLogStream': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.id),
  'flutter.stopLogStream': (v) => record(v) && optionalString(v.workspaceId),
  'flutter.sdkInfo': (v) => record(v),
  'flutter.openDevToolsPage': (v) => record(v) && optionalString(v.page),
  'flutter.project': (v) => record(v) && (v.platformTypes === undefined || (Array.isArray(v.platformTypes) && v.platformTypes.every((p) => typeof p === 'string'))),
  'flutter.enablePlatform': (v) => record(v) && optionalString(v.platform),
  'flutter.analyze': (v) => record(v),
  'flutter.openFile': (v) => record(v) && hasString(v, 'path'),
  'flutter.compare.open': widgetFeedbackAgents,
  'flutter.diagnostic.send': v => record(v) && widgetPickerContext(v) && Number.isSafeInteger(v.firstId) && typeof v.agentId === 'string' && v.agentId.length <= 512,
  'flutter.compare': v => {
    if (!record(v) || typeof v.marker !== 'string' || !/^[a-f0-9]{64}$/.test(v.marker)) return false
    if (v.action === 'context') return true
    if (v.action === 'capture' && (typeof v.runId !== 'string' || !v.runId || v.runId.length > 512)) return false
    if (v.action === 'capture' && typeof v.url === 'string') return v.url.length > 0 && v.url.length <= 2048
    if (typeof v.revision !== 'string' || v.revision.length !== 36) return false
    if (v.action === 'capture') return v.url === undefined
    if (v.action === 'read') return (v.side === 'screen' || v.side === 'design') && typeof v.offset === 'number' && Number.isSafeInteger(v.offset) && v.offset >= 0 && v.offset < 10485760
    return v.action === 'send' && typeof v.agentId === 'string' && v.agentId.length <= 512 && typeof v.differing === 'number' && typeof v.total === 'number' && Number.isSafeInteger(v.differing) && Number.isSafeInteger(v.total) && v.differing >= 0 && v.total >= v.differing && v.total > 0
  },
  'flutter.openLogEditor': (v) => runLogInput(v),
  'flutter.logEditorContext': (v) => record(v) && typeof v.marker === 'string' && /^[a-f0-9]{64}$/.test(v.marker),
  'flutter.runLogs': (v) => runLogInput(v),
  'flutter.clearRunLogs': (v) => runLogInput(v),
  'flutter.copyRunLogs': (v) => runLogInput(v, true),
  'agent.integration': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.packageName),
  'agent.refreshMode': (v) => record(v) && ['off', 'reload', 'smart'].includes(String(v.mode)) && optionalString(v.workspaceId),
  'agent.setup': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.packageName),
  'agent.setup.prepare': (v) => setupRequest(v),
  'agent.setup.apply': (v) => record(v) && hasString(v, 'previewId') && optionalString(v.workspaceId) && optionalString(v.packageName),
  'agent.setup.check': (v) => record(v) && optionalString(v.workspaceId) && optionalString(v.packageName),
  'agent.setup.update': (v) => setupRequest(v),
  'agent.setup.remove': (v) => setupRequest(v)
}

export function assertCommandInput<K extends CommandName>(name: K, value: unknown): asserts value is CommandInput<K> {
  if (!inputChecks[name](value)) throw new Error(`Invalid input for ${name}`)
}

export function assertCommandOutput<K extends CommandName>(name: K, value: unknown): asserts value is CommandOutput<K> {
  if (['flutter.prepareAvd', 'flutter.openBuildDirectory', 'flutter.startLogStream', 'flutter.stopLogStream', 'flutter.pub'].includes(name) && typeof value === 'string') return
  if (name === 'agent.setup' || name === 'agent.setup.check') {
    if (!setupState(value)) throw new Error(`Invalid output for ${name}`)
    return
  }
  if (name === 'agent.setup.prepare' || name === 'agent.setup.update' || name === 'agent.setup.remove') {
    if (!setupPreview(value)) throw new Error(`Invalid output for ${name}`)
    return
  }
  if (name === 'agent.setup.apply') {
    if (!setupResult(value)) throw new Error(`Invalid output for ${name}`)
    return
  }
  if (name === 'flutter.widgetFeedback.agents') {
    if (!widgetFeedbackAgentSnapshot(value)) throw new Error(`Invalid output for ${name}`)
    return
  }
  if (name === 'flutter.widgetFeedback.copy') {
    if (!record(value) || value.message !== null && typeof value.message !== 'string') throw new Error(`Invalid output for ${name}`)
    return
  }
  if (name.startsWith('flutter.widgetPicker.')) {
    if (!widgetPickerSnapshot(value)) throw new Error(`Invalid output for ${name}`)
    return
  }
  if (!record(value)) throw new Error(`Invalid output for ${name}`)
}
