// The worker owns session state. The panel only keeps transient UI choices for this workspace.
import {
  Badge, Button, Callout, Checkbox, CodeView, Input, Link, Select, shell, Collapsible, Heading, IconButton, List, ListItem, Row, Stack, Tab, Tabs, Text, Textarea, Tree, env, plugin as orcaPlugin, on, read, set, type TreeItem
} from 'orca'
import { status, progress, runError, logLines, logHistory, mode, build, canRerun, session, logStream, applySessionSnapshot, resetSessionState } from './presentation/panel/state/session.ts'
import { packages, projectNames, activePackage, devices, emulators, selected, project, configuration, configs, resetWorkspaceState, applyWorkspaceSnapshot, workspace, requests } from './presentation/panel/state/workspace.ts'
import { language as lang } from './presentation/panel/state/settings.ts'
import { tab } from './presentation/panel/state/navigation.ts'
import { createRunLogActions } from './presentation/panel/actions/run-logs.ts'
import { LogsTab } from './presentation/panel/tabs/LogsTab.tsx'
import { pending, result, fallback, resetOperationsState } from './presentation/panel/state/operations.ts'
import { loadPanelSettings } from './presentation/panel/actions/settings.ts'
import { createCommandActions } from './presentation/panel/actions/commands.ts'
import { createOperationActions } from './presentation/panel/actions/operations.ts'
import { createWorkspaceActions } from './presentation/panel/actions/workspace.ts'
import { createProjectActions } from './presentation/panel/actions/project.ts'
import { createDeviceActions } from './presentation/panel/actions/devices.ts'
import { createRunActions, runTarget as getRunTarget } from './presentation/panel/actions/run.ts'
import { text as panelText } from './presentation/panel/shared/language.ts'
import { formFromEntry } from './domain/configuration/form.ts'
import { Header as PanelHeader } from './presentation/panel/components/Header.tsx'
import { RunTab as PanelRunTab } from './presentation/panel/tabs/RunTab.tsx'
import { launchText, openConfigurationEditor, resetConfigurationState } from './presentation/panel/configuration/state.ts'
import { createConfigurationActions } from './presentation/panel/actions/configuration.ts'
import { loadSdkInfo } from './presentation/panel/actions/sdk.ts'
import { createDevToolsActions } from './presentation/panel/actions/devtools.ts'
import { createToolsActions } from './presentation/panel/actions/tools.ts'
import { createProblemActions } from './presentation/panel/actions/problems.ts'
import { DevToolsTab } from './presentation/panel/tabs/DevToolsTab.tsx'
import { ToolsTab } from './presentation/panel/tabs/ToolsTab.tsx'
import { ProblemsTab } from './presentation/panel/tabs/ProblemsTab.tsx'
import { SettingsTab } from './presentation/panel/tabs/SettingsTab.tsx'
import { resetDevToolsState, widgetParentIndex, widgetPicker } from './presentation/panel/state/devtools.ts'
import { widgetFeedback, widgetFeedbackAgentId, widgetFeedbackAgents, resetWidgetFeedback, ensureWidgetFeedback } from './presentation/panel/state/widget-feedback.ts'
import { createWidgetFeedbackActions } from './presentation/panel/actions/widget-feedback.ts'
import { WidgetFeedback } from './presentation/panel/components/WidgetFeedback.tsx'
import { sdkInfoData, resetToolsState } from './presentation/panel/state/tools.ts'
import { resetProblemsState } from './presentation/panel/state/problems.ts'
import { gpsPreset, avdImages, avdImage, avdName, resetDeviceState } from './presentation/panel/state/device.ts'
import { buildKind, resetBuildState } from './presentation/panel/state/build.ts'
import { tests, resetTestingState } from './presentation/panel/state/testing.ts'
import { pub, pubLoading, resetPackageState } from './presentation/panel/state/packages.ts'
import { createBuildActions } from './presentation/panel/actions/build.ts'
import { createTestingActions } from './presentation/panel/actions/testing.ts'
import { createPackageActions } from './presentation/panel/actions/packages.ts'
import { BuildTab as PanelBuildTab } from './presentation/panel/tabs/BuildTab.tsx'
import { TestsTab as PanelTestsTab } from './presentation/panel/tabs/TestsTab.tsx'
import { PackagesView as PanelPackagesView } from './presentation/panel/components/PackagesView.tsx'
import { LocalizationsView } from './presentation/panel/components/LocalizationsView.tsx'
import type { AvailableDevice, AvailableEmulator } from './contracts/devices.ts'
import { createPanelClient } from './presentation/panel/shared/requests.ts'
import type { BuildSnapshot, BuildOption, BuildHistoryEntry } from './contracts/build.ts'
import type { SessionSnapshot } from './contracts/session.ts'
import type { ProjectSnapshot } from './contracts/quality.ts'
import type { AgentAutoRefreshMode } from './contracts/agent.ts'

const transport = orcaPlugin as unknown as Parameters<typeof createPanelClient>[0] & {
  on(event: string, handler: (payload: unknown) => void): { dispose(): void }
}
const rpc = createPanelClient(transport)
const plugin = { on: transport.on.bind(transport) }

type Device = AvailableDevice
type Emulator = AvailableEmulator
type Build = BuildSnapshot
type Snapshot = SessionSnapshot
type Project = ProjectSnapshot

const building = () => ['building', 'cancelling'].includes(read(build)?.state ?? '')

// Every component reads the language it renders in, so a change redraws the whole panel.
// Outside a render it only reads the current value.
function useText() {
  const language = read(lang)
  return (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => panelText(language, text, vars)
}

function apply(snapshot: Snapshot, deviceList?: Device[]): void {
  if (!applyWorkspaceSnapshot(snapshot, workspace.get(), deviceList)) return
  set(tests, snapshot.tests ?? null)
  applySessionSnapshot(snapshot, workspace.get(), workspace.get)
}

const operations = createOperationActions(requests)
const { fail, guarded, selecting } = operations
const commands = createCommandActions(rpc, requests.get, guarded, workspace.get)
const act = (id: string) => commands.run(id)
const projectActions = createProjectActions(rpc, { generation: requests.get, guarded, fail })
const deviceActions = createDeviceActions(rpc, {
  generation: requests.get, onSnapshot: (snapshot, list) => apply(snapshot as Snapshot, list as Device[]),
  refreshProject: projectActions.refreshProject, fail, guarded
})
const configurationActions = createConfigurationActions(rpc, workspace.get, guarded, requests.get, fail, (message) => set(result, message ? { tone: 'success', text: message } : null))
const runActions = createRunActions(rpc, workspace.get, guarded, configurationActions.refresh, deviceActions.refreshDevices)
const testingActions = createTestingActions(rpc, workspace.get, requests.get, guarded, fail)
const resetPanelState = () => {
  runLogsActions.reset()
  resetWorkspaceState(); resetSessionState(); set(mode, ''); resetBuildState(); set(build, null); resetOperationsState(); resetConfigurationState(); resetDeviceState()
  resetToolsState(); resetDevToolsState(); resetWidgetFeedback(); resetTestingState(); resetPackageState(); resetProblemsState()
}
const workspaceActions = createWorkspaceActions(rpc, {
  reset: resetPanelState,
  refreshConfigurations: () => void configurationActions.refresh(),
  refreshDevices: () => void deviceActions.refreshDevices(),
  refreshEmulators: () => void deviceActions.refreshEmulators(),
  refreshTests: () => void testingActions.refreshTests(),
  fail
})
const loadWorkspace = async (rescan = false, name?: string) => {
  const load = workspaceActions.load(rescan, name)
  const generation = requests.get()
  await load
  if (generation === requests.get() && read(activePackage)) {
    toolsActions.refreshAgentIntegration()
    toolsActions.loadAgentSetup()
  }
}
const openDevTools = (page: string) => commands.openDevTools(page)
const openProblem = (file: string) => projectActions.openFile(file)

async function loadSettings() {
  await loadPanelSettings(env.locale)
}

const buildActions = createBuildActions(rpc, workspace.get, requests.get, guarded, fail)
const packageActions = createPackageActions(rpc, workspace.get, requests.get, guarded, fail)
const devToolsActions = createDevToolsActions(rpc, requests.get, workspace.get, () => read(activePackage), () => read(logHistory)?.historyId ?? null, guarded, (file) => void openProblem(file))
const feedbackActions = createWidgetFeedbackActions(rpc, workspace.get, () => read(activePackage), () => read(logHistory)?.historyId ?? null, () => read(widgetPicker), () => read(widgetParentIndex), requests.get, guarded)
const toolsActions = createToolsActions(rpc, requests.get, workspace.get, () => read(selected), () => read(activePackage), guarded)
const syncAgentMode = async (value: AgentAutoRefreshMode) => { await rpc.request('agent.refreshMode', { mode: value, workspaceId: workspace.get() }); toolsActions.refreshAgentIntegration() }
const problemActions = createProblemActions(rpc, requests.get, guarded, (text, vars) => panelText(read(lang), text, vars as Record<string, string | number | boolean | null | undefined>), async (file) => { await openProblem(file) })
const runLogsActions = createRunLogActions(rpc, workspace.get, () => read(activePackage), requests.get)
const loadBuildOptions = buildActions.loadBuildOptions
const loadSigning = buildActions.loadSigning
const loadPackages = packageActions.loadPackages
const refreshTests = testingActions.refreshTests

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: { subscriptions: unknown[] }): void {
  // A components panel can remount in the same JS module after the sidebar is hidden.
  workspace.set(null)
  requests.next()
  void loadSettings()
  ctx.subscriptions.push(plugin.on('agent.changed', () => { void toolsActions.observe().catch(fail) }))
  ctx.subscriptions.push(plugin.on('flutter.widgetFeedback.agents', (payload) => {
    const snapshot = payload as import('./contracts/widget-feedback.ts').WidgetFeedbackAgentsSnapshot
    if (snapshot.workspaceId === workspace.get()) {
      set(widgetFeedbackAgents, snapshot)
      if (!snapshot.agents.some((agent) => agent.id === read(widgetFeedbackAgentId))) set(widgetFeedbackAgentId, null)
    }
  }))
  ctx.subscriptions.push(plugin.on('flutter.sourcesRefreshed', (payload) => {
    const refresh = payload as { workspaceId: string; runId: string }
    const state = read(widgetFeedback)
    if (!state?.context || refresh.workspaceId !== state.context.workspaceId || refresh.runId !== state.context.runId) return
    const picker = read(widgetPicker)
    set(widgetFeedback, { ...state, staleGeneration: picker?.widget ? picker.generation : null, staleIds: state.annotations.filter(item => item.source).map(item => item.id) })
  }))
  ctx.subscriptions.push(plugin.on('flutter.widgetPicker', (payload) => {
    const picker = payload as import('./contracts/devtools.ts').WidgetPickerSnapshot
    if (picker.context?.workspaceId === workspace.get() || picker.context === null) {
      const current = read(widgetPicker)
      if (!current || picker.generation >= current.generation) {
        if (picker.generation !== current?.generation) set(widgetParentIndex, 0)
        set(widgetPicker, picker)
        if (picker.context && picker.widget) ensureWidgetFeedback(picker.context)
      }
    }
  }))
  ctx.subscriptions.push(plugin.on('flutter.state', (payload) => {
    const snapshot = payload as Snapshot
    const wasRunning = read(session)?.canReload
    apply(snapshot)
    if (snapshot.workspaceId === workspace.get()) {
      runLogsActions.observe()
      if (wasRunning !== read(session)?.canReload) void toolsActions.observe().catch(fail)
      const runId = snapshot.logHistory?.historyId
      if (snapshot.workspaceId && runId) {
        const request = requests.get()
        const before = read(widgetPicker)
        void rpc.request('flutter.widgetPicker.state', { workspaceId: snapshot.workspaceId, packageName: snapshot.packageName, runId }).then((picker) => {
          if (request === requests.get() && read(widgetPicker) === before && (picker.context?.workspaceId === workspace.get() || picker.context === null)) { set(widgetPicker, picker); if (picker.context && picker.widget) ensureWidgetFeedback(picker.context) }
        }).catch(() => {})
      }
    }
  }))
  ctx.subscriptions.push(on('workspace.changed', ({ context }) => {
    const id = context?.workspaceId ?? null
    if (id === workspace.get() && id !== null) return
    // With no id (a folder workspace, or no workspace focused) the worker says which one it acts on.
    workspace.set(id)
    resetToolsState()
    void loadWorkspace()
  }))
}

// Stays above the tabs: the state, the run controls and the last message or error of the current workspace.
export default function Panel() {
  const t = useText()
  const last = read(result)
  const roots = read(packages)
  const area = read(tab)
  const side = area === 'problems' || area === 'settings' || area === 'packages' ? area : null
  const openLogEditor = () => void guarded(async () => {
    const runId = read(logHistory)?.historyId
    const workspaceId = workspace.get()
    if (runId && workspaceId) await rpc.request('flutter.openLogEditor', { workspaceId, packageName: read(activePackage), runId })
  })
  const changeTab = (v: string) => { set(tab, v); if (v === 'build') { void loadSigning(read(buildKind)); void loadBuildOptions() }; if (v === 'logs') runLogsActions.open() }
  if (!roots) return <Text muted>{t('Checking for Flutter projects…')}</Text>
  if (!roots.length) return (
    <Stack gap="sm">
      <Text muted>{last?.text ?? t('No Flutter project in this workspace.')}</Text>
      <Button icon="refresh" onPress={() => void loadWorkspace(true)}>{t('Check again')}</Button>
    </Stack>
  )
  return (
    <Stack gap="md">
      {roots.length > 1 && roots.every((v) => read(projectNames)[v]) ? <Select label={t('Package')} value={read(activePackage) ?? ''} options={roots.map((v) => ({ value: v, label: read(projectNames)[v] }))} disabled={!!read(session) || building()} onChange={(v) => { resetToolsState(); void loadWorkspace(false, v) }} /> : null}
      <PanelHeader t={t} busy={!!read(session) || read(pending) || building()} needsDevice={getRunTarget(t, act).needsDevice} start={getRunTarget(t, act).start} act={act} loadPackages={() => { if (!read(pub)) void loadPackages() }} refresh={() => void loadWorkspace(true)} building={building()} result={last} cancelPick={devToolsActions.cancelWidgetPicker} pickWidget={() => { set(tab, 'run'); devToolsActions.startWidgetPicker(); feedbackActions.loadAgents() }} />
      {side ? (
        <Row justify="between" align="center">
          <Heading level={3}>{side === 'problems' ? t('Problems') : side === 'packages' ? t('Packages') : t('Settings')}</Heading>
          <Row gap="none">
            {side === 'packages' ? <IconButton size="sm" icon="refresh" label={t('Refresh')} tooltip={t('Refresh packages')} disabled={read(pubLoading)} onPress={() => void loadPackages()} /> : null}
            <IconButton size="sm" icon="close" label={t('Back to the tabs')} tooltip={t('Back to the tabs')} onPress={() => set(tab, 'run')} />
          </Row>
        </Row>
      ) : null}
      {side === 'problems' ? <ProblemsTab t={t} actions={problemActions} run={act} /> : side === 'settings' ? <SettingsTab t={t} guarded={guarded} syncAgentMode={syncAgentMode} /> : side === 'packages' ? <PanelPackagesView t={t} actions={packageActions} /> : (
        <Tabs label={t('Flutter areas')} value={['run', 'build', 'tests', 'logs'].includes(area) ? area : ''} onChange={changeTab}>
          <Tab value="run" label={t('Run')}><PanelRunTab configActions={configurationActions} t={t} act={act} widgetActions={{ startWidgetPicker: devToolsActions.startWidgetPicker, cancelWidgetPicker: devToolsActions.cancelWidgetPicker, openFile: devToolsActions.openFile, selectedParent: read(widgetParentIndex), onParent: (index: number) => set(widgetParentIndex, index) }} feedback={<WidgetFeedback t={t} picker={read(widgetPicker)} selectedParent={read(widgetParentIndex)} feedback={read(widgetFeedback)} agents={read(widgetFeedbackAgents)} selectedAgentId={read(widgetFeedbackAgentId)} actions={feedbackActions} />} selectConfiguration={(name) => { set(mode, ''); void selecting(() => runActions.pickConfiguration(name)) }} selectDevice={(id) => void selecting(() => runActions.pickDevice(id))} openLogs={() => changeTab('logs')} openLogEditor={openLogEditor} clearLogs={runLogsActions.clear} openEditor={(name, entry) => openConfigurationEditor(name, entry, formFromEntry, read(launchText), requests.get())} devices={{ t, guarded, enablePlatform: projectActions.enablePlatform, launchEmulator: (id) => void deviceActions.launchEmulator(id), loadImages: deviceActions.loadImages, prepareAvd: deviceActions.prepareAvd, setGps: deviceActions.setGps }} devTools={<DevToolsTab t={t} workspaceId={workspace.get()} openPage={(page) => page ? openDevTools(page) : act('openDevTools')} loadWidgetTree={devToolsActions.loadWidgetTree} openFile={(file) => void openProblem(file)} guarded={guarded} />} tools={<ToolsTab t={t} run={act} openSettings={() => set(tab, 'settings')} packageActions={packageActions} loadSdkInfo={loadSdkInfo(rpc, requests.get, workspace.get, (value) => set(sdkInfoData, value), fail)} actions={toolsActions} workspaceId={workspace.get()} />} /></Tab>
          <Tab value="build" label={t('Build')}><PanelBuildTab t={t} actions={buildActions} /></Tab>
          <Tab value="tests" label={t('Tests')}><PanelTestsTab t={t} actions={testingActions} openFile={(file) => void openProblem(file)} /></Tab>
          <Tab value="logs" label={t('Logs')}><LogsTab t={t} actions={runLogsActions} openLogEditor={openLogEditor} /></Tab>
        </Tabs>
      )}
    </Stack>
  )
}
