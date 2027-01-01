import type { CompareInput, CompareReply, TokenState } from './figma.ts'
import type { BuildHistoryEntry, BuildOption } from './build.ts'
import type { ConfigurationList, ConfigurationWriteResult, EditableConfiguration, LaunchConfiguration } from './configuration.ts'
import type { AvailableDevice, AvailableEmulator } from './devices.ts'
import type { ProjectSnapshot, SdkInfoSnapshot, SigningCheck } from './quality.ts'
import type { SessionSnapshot } from './session.ts'
import type { TestSnapshot } from './testing.ts'
import type { WidgetPickerSnapshot, WidgetTreeSnapshot } from './devtools.ts'
import type { RunLogClearInput, RunLogCopyInput, RunLogPage, RunLogPageInput } from './run-logs.ts'
import type { AgentIntegrationState, AgentAutoRefreshMode, AgentSetupApplyInput, AgentSetupCheckInput, AgentSetupOperationResult, AgentSetupPreview, AgentSetupRequest, AgentSetupState } from './agent.ts'
import type { WidgetFeedbackAgentsInput, WidgetFeedbackAgentsSnapshot, WidgetFeedbackCopyInput, WidgetFeedbackSendInput } from './widget-feedback.ts'

export type PanelActionResult = { message: string | null; externalUrl?: string }
export type MessageResult = { message: string | null }
export type Problem = { severity: string; file: string; line: number; message: string; display: string }
export type LocalizationsResult = {
  workspaceId: string
  packageName: string | null
  template: string | null
  notice: string | null
  locales: { file: string; locale: string; total: number; missing: string[]; error?: string }[]
}
export type DeviceLogsResult = { workspaceId: string; id: string | undefined; source: string; lines: string[] }
export type AndroidImagesResult = { workspaceId: string; images: { id: string; label: string }[] }
export type BuildOptionsResult = { workspaceId: string; targets: BuildOption[]; history: BuildHistoryEntry[] }
export type TestsResult = { workspaceId: string; files: string[]; run: TestSnapshot | null }
export type AnalyzeResult = { problems: Problem[] }
export type PubResult = { workspaceId: string | null; packages: Record<string, unknown>[] }
export type Scope = Record<string, unknown>
export type EditableCommandConfiguration = Omit<EditableConfiguration, 'configuration'> & { configuration: Record<string, unknown> | null }
export type WidgetPickerContextInput = { workspaceId: string; packageName: string | null; runId: string }

export type CommandMap = {
  'flutter.compare.open': { input: {workspaceId: string}; output: MessageResult & {tokenState: TokenState; running: boolean} }
  'flutter.compare': { input: CompareInput; output: CompareReply }
  'flutter.diagnostic.send': { input: WidgetPickerContextInput & {firstId: number; agentId: string}; output: {accepted: boolean} }
  'flutter.do': { input: { id: string; workspaceId?: string | null }; output: PanelActionResult }
  'flutter.build': { input: { workspaceId: string | null; packageName: string | null; target: string; mode: string; configuration: string | null }; output: Record<string, unknown> }
  'flutter.cancelBuild': { input: { workspaceId?: string | null }; output: Record<string, unknown> }
  'flutter.buildOptions': { input: Record<string, never>; output: BuildOptionsResult }
  'flutter.openBuildDirectory': { input: { workspaceId?: string | null; packageName?: string | null; target: string; mode: string }; output: string | MessageResult }
  'flutter.localizations': { input: Record<string, never>; output: LocalizationsResult }
  'flutter.releaseChecks': { input: { target: string; workspaceId?: string | null }; output: { workspaceId: string; target: string; checks: SigningCheck[] } }
  'flutter.tests': { input: Record<string, never>; output: TestsResult }
  'flutter.startTests': { input: { workspaceId?: string | null; packageName?: string | null; scope: Scope; coverage?: boolean; device?: string | null }; output: TestSnapshot | Record<string, unknown> }
  'flutter.cancelTests': { input: { workspaceId?: string | null }; output: Record<string, unknown> }
  'flutter.pubOutdated': { input: Record<string, never>; output: PubResult }
  'flutter.pub': { input: { action: string; names?: string[]; dev?: boolean }; output: string | MessageResult }
  'flutter.context': { input: { rescan?: boolean }; output: SessionSnapshot }
  'flutter.selectPackage': { input: { name: string; workspaceId: string }; output: SessionSnapshot }
  'flutter.devices': { input: Record<string, never>; output: SessionSnapshot & { devices: AvailableDevice[] } }
  'flutter.launchConfigurations': { input: Record<string, never>; output: ConfigurationList }
  'flutter.selectConfiguration': { input: { name: string; workspaceId?: string | null }; output: MessageResult }
  'flutter.writeLaunchConfiguration': { input: EditableCommandConfiguration & { workspaceId?: string | null }; output: ConfigurationWriteResult }
  'flutter.selectDevice': { input: { id: string; workspaceId?: string | null }; output: MessageResult }
  'flutter.emulators': { input: Record<string, never>; output: { emulators: AvailableEmulator[] } }
  'flutter.androidImages': { input: Record<string, never>; output: AndroidImagesResult }
  'flutter.prepareAvd': { input: { workspaceId?: string | null; image?: string; name?: string }; output: string | MessageResult }
  'flutter.launchEmulator': { input: { id: string }; output: MessageResult }
  'flutter.setGps': { input: { workspaceId?: string | null; id?: string; preset?: string }; output: MessageResult }
  'flutter.deviceLogs': { input: { workspaceId?: string | null; id?: string }; output: DeviceLogsResult }
  'flutter.widgetTree': { input: { workspaceId?: string | null }; output: WidgetTreeSnapshot }
  'flutter.widgetPicker.start': { input: WidgetPickerContextInput; output: WidgetPickerSnapshot }
  'flutter.widgetPicker.cancel': { input: WidgetPickerContextInput; output: WidgetPickerSnapshot }
  'flutter.widgetPicker.state': { input: WidgetPickerContextInput; output: WidgetPickerSnapshot }
  'flutter.widgetFeedback.copy': { input: WidgetFeedbackCopyInput; output: MessageResult }
  'flutter.widgetFeedback.send': { input: WidgetFeedbackSendInput; output: MessageResult }
  'flutter.widgetFeedback.agents': { input: WidgetFeedbackAgentsInput; output: WidgetFeedbackAgentsSnapshot }
  'flutter.startLogStream': { input: { workspaceId?: string | null; id?: string }; output: string | MessageResult }
  'flutter.stopLogStream': { input: { workspaceId?: string | null }; output: string | MessageResult }
  'flutter.sdkInfo': { input: Record<string, never>; output: SdkInfoSnapshot }
  'flutter.openDevToolsPage': { input: { page?: string }; output: PanelActionResult }
  'flutter.project': { input: { platformTypes?: string[] }; output: ProjectSnapshot }
  'flutter.enablePlatform': { input: { platform?: string }; output: MessageResult }
  'flutter.analyze': { input: Record<string, never>; output: AnalyzeResult }
  'flutter.openFile': { input: { path: string }; output: MessageResult }
  'flutter.openLogEditor': { input: RunLogClearInput; output: MessageResult }
  'flutter.logEditorContext': { input: { marker: string }; output: { scope: RunLogClearInput | null; clearRevision: number; lastId: number | null } }
  'flutter.runLogs': { input: RunLogPageInput; output: RunLogPage }
  'flutter.clearRunLogs': { input: RunLogClearInput; output: SessionSnapshot }
  'flutter.copyRunLogs': { input: RunLogCopyInput; output: MessageResult }
  'agent.integration': { input: { workspaceId?: string | null; packageName?: string | null }; output: AgentIntegrationState }
  'agent.refreshMode': { input: { mode: AgentAutoRefreshMode; workspaceId?: string | null }; output: AgentIntegrationState }
  'agent.setup': { input: { workspaceId?: string | null; packageName?: string | null }; output: AgentSetupState }
  'agent.setup.prepare': { input: AgentSetupRequest & { workspaceId?: string | null; packageName?: string | null }; output: AgentSetupPreview }
  'agent.setup.apply': { input: AgentSetupApplyInput; output: AgentSetupOperationResult }
  'agent.setup.check': { input: AgentSetupCheckInput; output: AgentSetupState }
  'agent.setup.update': { input: AgentSetupRequest & { workspaceId?: string | null; packageName?: string | null }; output: AgentSetupPreview }
  'agent.setup.remove': { input: AgentSetupRequest & { workspaceId?: string | null; packageName?: string | null }; output: AgentSetupPreview }
}


export type CommandName = keyof CommandMap
export type CommandInput<K extends CommandName> = CommandMap[K]['input']
export type CommandOutput<K extends CommandName> = CommandMap[K]['output']
export type PanelCommandName = CommandName
