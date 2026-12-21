// The worker owns session state. The panel only keeps transient UI choices for this workspace.
import {
  atom, Badge, Button, Callout, Checkbox, CodeView, Input, Link, Select, shell, Collapsible, Heading, IconButton, List, ListItem, Row, Stack, Tab, Tabs, Text, Textarea, Tree, env, plugin as orcaPlugin, on, read, set, type TreeItem
} from 'orca'
import { status, progress, runError, logLines, mode, build, canRerun, session, logStream, applySessionSnapshot } from './presentation/panel/state/session.ts'
import { packages, projectNames, activePackage, devices, emulators, selected, project, configuration, configs, resetWorkspaceState } from './presentation/panel/state/workspace.ts'
import { language as lang } from './presentation/panel/state/settings.ts'
import { tab } from './presentation/panel/state/navigation.ts'
import { pending, result, fallback } from './presentation/panel/state/operations.ts'
import { resetSessionState } from './presentation/panel/state/session.ts'
import { loadPanelSettings } from './presentation/panel/actions/settings.ts'
import { createCommandActions } from './presentation/panel/actions/commands.ts'
import { text as panelText } from './presentation/panel/shared/language.ts'
import { configurationFromForm, emptyForm, formFromEntry, type ConfigForm } from './presentation/panel/configuration/form'
import { Header as PanelHeader } from './presentation/panel/components/Header.tsx'
import { RunTab as PanelRunTab } from './presentation/panel/tabs/RunTab.tsx'
import { editing as panelEditing, openConfigurationEditor } from './presentation/panel/configuration/state.ts'
import { createConfigurationActions } from './presentation/panel/actions/configuration.ts'
import { loadSdkInfo } from './presentation/panel/actions/sdk.ts'
import { createDevToolsActions } from './presentation/panel/actions/devtools.ts'
import { createToolsActions } from './presentation/panel/actions/tools.ts'
import { createProblemActions } from './presentation/panel/actions/problems.ts'
import { DevToolsTab } from './presentation/panel/tabs/DevToolsTab.tsx'
import { ToolsTab } from './presentation/panel/tabs/ToolsTab.tsx'
import { ProblemsTab } from './presentation/panel/tabs/ProblemsTab.tsx'
import { SettingsTab } from './presentation/panel/tabs/SettingsTab.tsx'
import { widgetSelected, widgetExpanded } from './presentation/panel/state/devtools.ts'
import { nativeLogs, logSearch, sdkInfoData } from './presentation/panel/state/tools.ts'
import { problems, problemLevel } from './presentation/panel/state/problems.ts'
import { gpsPreset, avdImages, avdImage, avdName } from './presentation/panel/state/device.ts'
import { buildKind, buildOptions, buildHistory, signing, availableKinds, buildKindLabel, releaseTarget } from './presentation/panel/state/build.ts'
import { tests, testFiles, coverageWanted, testDevice, testSelected, testExpanded } from './presentation/panel/state/testing.ts'
import { pub, pubLoading, pubSelected, pubAddName, pubAddDev, localizations, type PubPackage } from './presentation/panel/state/packages.ts'
import { createBuildActions } from './presentation/panel/actions/build.ts'
import { createTestingActions } from './presentation/panel/actions/testing.ts'
import { createPackageActions } from './presentation/panel/actions/packages.ts'
import { BuildTab as PanelBuildTab } from './presentation/panel/tabs/BuildTab.tsx'
import { TestsTab as PanelTestsTab } from './presentation/panel/tabs/TestsTab.tsx'
import { PackagesView as PanelPackagesView } from './presentation/panel/components/PackagesView.tsx'
import { LocalizationsView } from './presentation/panel/components/LocalizationsView.tsx'
import type { AvailableDevice, AvailableEmulator } from './contracts/devices.ts'
import { createPanelClient } from './presentation/panel/shared/requests.ts'
import type { LaunchConfiguration } from './contracts/configuration.ts'
import type { BuildSnapshot, BuildOption, BuildHistoryEntry } from './contracts/build.ts'
import type { SessionSnapshot } from './contracts/session.ts'
import type { ProjectSnapshot } from './contracts/quality.ts'

const transport = orcaPlugin as unknown as Parameters<typeof createPanelClient>[0] & {
  on(event: string, handler: (payload: unknown) => void): { dispose(): void }
}
const rpc = createPanelClient(transport)
const plugin = { on: transport.on.bind(transport) }

type Device = AvailableDevice
type Emulator = AvailableEmulator
type Build = BuildSnapshot
type Snapshot = SessionSnapshot
type LaunchListing = { workspaceId?: string; configurations?: LaunchConfiguration[]; selected?: string | null; text?: string | null }
// What the editor shows of the file it will change; `expected` goes back to the worker unchanged.
type Editor = {
  originalName: string | null
  form: ConfigForm
  expected: string | null
  preview: { text: string; jsonc: boolean; created: boolean; count: number; linked?: boolean; linkTarget?: string | null } | null
  removing: boolean
}
type Project = ProjectSnapshot

const building = () => ['building', 'cancelling'].includes(read(build)?.state ?? '')
const launchText = atom<string | null>(null)
const editing = atom<Editor | null>(null)
let workspaceId: string | null = null
let generation = 0

// Every component reads the language it renders in, so a change redraws the whole panel.
// Outside a render it only reads the current value.
function useText() {
  const language = read(lang)
  return (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => panelText(language, text, vars)
}

function fail(error: unknown): void {
  const text = error instanceof Error ? error.message : String(error)
  set(result, { tone: 'danger', text: text.replace(/(?:https?|wss?):\/\/\S+/g, '[link]').slice(0, 1500) })
}

function apply(snapshot: Snapshot): void {
  if (snapshot.workspaceId !== workspaceId) return
  set(packages, snapshot.projects)
  set(projectNames, snapshot.projectNames ?? {})
  set(activePackage, snapshot.packageName)
  set(selected, snapshot.device?.id ?? null)
  set(configuration, snapshot.configuration ?? null)
  set(tests, snapshot.tests ?? null)
  applySessionSnapshot(snapshot, workspaceId, () => workspaceId)
}

async function guarded(work: () => Promise<string | void | null>): Promise<void> {
  const request = generation
  try {
    const message = await work()
    if (request === generation) set(result, message ? { tone: 'success', text: message } : null)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

// 120 s is the longest a request may wait: Pub Get for All Projects and starting DevTools take longer than the 30 s default.

const commands = createCommandActions(rpc, () => generation, guarded, () => workspaceId)
const act = (id: string) => commands.run(id)

async function selecting(action: () => Promise<void>) {
  const request = generation
  set(pending, true)
  try { await action() } finally { if (request === generation) set(pending, false) }
}

// Platform types of the devices and emulators decide which "Enable <platform>" rows show (Dart-Code device_manager.ts).
async function refreshProject(): Promise<void> {
  const request = generation
  try {
    const types = [...read(devices).map((d) => d.platformType), ...read(emulators).map((e) => e.platformType)].filter((type): type is string => Boolean(type))
    const data = await rpc.request('flutter.project', { platformTypes: types }, { timeoutMs: 30000 })
    if (request === generation) set(project, data)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

async function refreshDevices(): Promise<void> {
  const request = generation
  try {
    const { devices: list, ...snapshot } = await rpc.request('flutter.devices', {}, { timeoutMs: 60000 })
    if (request !== generation) return
    set(devices, list)
    apply(snapshot as Snapshot)
    void refreshProject()
  } catch (error) {
    if (request === generation) fail(error)
  }
}

async function refreshEmulators(): Promise<void> {
  const request = generation
  try {
    const { emulators: list } = await rpc.request('flutter.emulators', {}, { timeoutMs: 60000 })
    if (request !== generation) return
    set(emulators, list as Emulator[])
    void refreshProject()
  } catch (error) {
    if (request === generation) fail(error)
  }
}

// The Dart and Flutter entries of .vscode/launch.json, as the Dart-Code extension lists them.
function applyLaunch(found: LaunchListing): void {
  if (found.workspaceId && found.workspaceId !== workspaceId) return
  set(configs, found.configurations ?? [])
  set(configuration, found.selected ?? null)
  set(launchText, found.text ?? null)
}

async function refreshConfigurations(): Promise<void> {
  const request = generation
  try {
    const found = await rpc.request('flutter.launchConfigurations', {}, { timeoutMs: 30000 })
    if (request !== generation) return
    applyLaunch(found)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

const pickConfiguration = (name: string) =>
  guarded(async () => {
    const message = (await rpc.request('flutter.selectConfiguration', { name, workspaceId }, { timeoutMs: 30000 })).message
    void refreshConfigurations()
    return message
  })

const pick = (id: string) =>
  guarded(async () => (await rpc.request('flutter.selectDevice', { id, workspaceId }, { timeoutMs: 60000 })).message)

// Starts the emulator or simulator, then looks for the new device while it boots.
const launchEmulator = (id: string) =>
  guarded(async () => {
    const message = (await rpc.request('flutter.launchEmulator', { id })).message
    const request = generation
    if (typeof setTimeout === 'function') for (const seconds of [15, 30, 60]) setTimeout(() => {
      if (request === generation && read(activePackage)) void refreshDevices()
    }, seconds * 1000)
    return message
  })

const enablePlatform = (platform: string) =>
  guarded(async () => (await rpc.request('flutter.enablePlatform', { platform })).message)

// A DevTools page opens in a browser tab inside Orca, connected to the running app.
const openDevTools = (page: string) => commands.openDevTools(page)

const openProblem = (file: string) =>
  guarded(async () => (await rpc.request('flutter.openFile', { path: file })).message)

async function loadSettings() {
  await loadPanelSettings(env.locale)
}

const buildActions = createBuildActions(rpc, () => workspaceId, () => generation, guarded, fail)
const testingActions = createTestingActions(rpc, () => workspaceId, () => generation, guarded, fail)
const packageActions = createPackageActions(rpc, () => workspaceId, () => generation, guarded, fail)
const devToolsActions = createDevToolsActions(rpc, () => generation, () => workspaceId, guarded)
const toolsActions = createToolsActions(rpc, () => generation, () => workspaceId, () => read(selected), guarded)
const problemActions = createProblemActions(rpc, () => generation, guarded, (text, vars) => panelText(read(lang), text, vars as Record<string, string | number | boolean | null | undefined>), async (file) => { await openProblem(file) })
const loadBuildOptions = buildActions.loadBuildOptions
const loadSigning = buildActions.loadSigning
const loadPackages = packageActions.loadPackages
const refreshTests = testingActions.refreshTests

async function loadWorkspace(rescan = false, name?: string) {
  const request = ++generation
  resetWorkspaceState()
  resetSessionState()
  set(mode, '')
  set(buildKind, 'apk:debug')
  set(build, null)
  set(pending, false)
  set(editing, null)
  set(panelEditing, null)
  set(launchText, null)
  set(signing, {})
  set(buildOptions, null)
  set(buildHistory, [])
  set(gpsPreset, null)
  set(avdImages, null)
  set(avdImage, '')
  set(avdName, '')
  set(nativeLogs, null)
  set(logSearch, '')
  set(tests, null)
  set(testFiles, [])
  set(testSelected, null)
  set(testExpanded, [])
  set(testDevice, '')
  set(pub, null)
  set(pubSelected, null)
  set(localizations, null)
  set(packages, null)
  set(projectNames, {})
  set(activePackage, null)
  set(configs, [])
  set(project, { platforms: [], extensions: [] })
  set(problems, null)
  set(problemLevel, 'all')
  set(result, null)
  set(fallback, null)
  try {
    const data = name ? await rpc.request('flutter.selectPackage', { name, workspaceId: workspaceId ?? '' }) : await rpc.request('flutter.context', { rescan })
    if (request !== generation) return
    // The worker's id is the one its snapshots and checks use; a folder workspace may not have given
    // the panel one, so it is taken from this fresh answer rather than from the event alone.
    workspaceId = data.workspaceId ?? null
    apply(data as Snapshot)
    if (!data.packageName) return
    void refreshConfigurations()
    void refreshDevices()
    void refreshEmulators()
    void refreshTests()
  } catch (error) {
    if (request !== generation) return
    set(packages, [])
    fail(error)
  }
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: { subscriptions: unknown[] }): void {
  // A components panel can remount in the same JS module after the sidebar is hidden.
  workspaceId = null
  generation++
  void loadSettings()
  ctx.subscriptions.push(plugin.on('flutter.state', (payload) => apply(payload as Snapshot)))
  ctx.subscriptions.push(on('workspace.changed', ({ context }) => {
    const id = context?.workspaceId ?? null
    if (id === workspaceId && id !== null) return
    // With no id (a folder workspace, or no workspace focused) the worker says which one it acts on.
    workspaceId = id
    set(configuration, null)
    set(devices, [])
    set(emulators, [])
    set(selected, null)
    set(session, null)
    set(sdkInfoData, null)
    set(widgetSelected, null)
    set(widgetExpanded, [])
    void loadWorkspace()
  }))
}

// What Run starts: the session's mode while it runs, else the chosen mode, the configuration's, or debug.
function runTarget() {
  const t = useText()
  const configsList = read(configs)
  const config = configsList.find((c) => c.name === read(configuration))
  // Flutter lists host platforms even when this package has no matching platform folder.
  // Keep the raw list for "Enable macos/web", but never offer those as runnable devices.
  const list = read(devices).filter((d) => !read(project).platforms.includes(d.platformType ?? ''))
  const current = read(session)
  const preferred = config?.deviceId ?? read(selected)
  const target = list.some((d) => d.id === preferred) ? preferred : null
  const runMode = current?.mode || read(mode) || config?.flutterMode || 'debug'
  const choices = list.map((d) => ({ value: d.id, label: d.name }))
  const needsDevice = !current && !target
  const start = () => void act(runMode === 'profile' ? 'runProfile' : runMode === 'release' ? 'runRelease' : read(mode) ? 'runDebug' : 'run')
  return { config, configsList, choices, target, runMode, needsDevice, start }
}

// Stays above the tabs: the state, the run controls and the last message or error of the current workspace.
export default function Panel() {
  const t = useText()
  const last = read(result)
  const roots = read(packages)
  const area = read(tab)
  const side = area === 'problems' || area === 'settings' || area === 'packages' ? area : null
  const changeTab = (v: string) => { set(tab, v); if (v === 'build') { void loadSigning(read(buildKind)); void loadBuildOptions() } }
  const configurationActions = createConfigurationActions(rpc, () => workspaceId, guarded, (listing) => applyLaunch(listing as LaunchListing))
  if (!roots) return <Text muted>{t('Checking for Flutter projects…')}</Text>
  if (!roots.length) return (
    <Stack gap="sm">
      <Text muted>{last?.text ?? t('No Flutter project in this workspace.')}</Text>
      <Button icon="refresh" onPress={() => void loadWorkspace(true)}>{t('Check again')}</Button>
    </Stack>
  )
  return (
    <Stack gap="md">
      {roots.length > 1 && roots.every((v) => read(projectNames)[v]) ? <Select label={t('Package')} value={read(activePackage) ?? ''} options={roots.map((v) => ({ value: v, label: read(projectNames)[v] }))} disabled={!!read(session) || building()} onChange={(v) => void loadWorkspace(false, v)} /> : null}
      <PanelHeader t={t} busy={!!read(session) || read(pending) || building()} needsDevice={runTarget().needsDevice} start={runTarget().start} act={act} loadPackages={() => { if (!read(pub)) void loadPackages() }} refresh={() => void loadWorkspace(true)} building={building()} result={last} />
      {side ? (
        <Row justify="between" align="center">
          <Heading level={3}>{side === 'problems' ? t('Problems') : side === 'packages' ? t('Packages') : t('Settings')}</Heading>
          <Row gap="none">
            {side === 'packages' ? <IconButton size="sm" icon="refresh" label={t('Refresh')} tooltip={t('Refresh packages')} disabled={read(pubLoading)} onPress={() => void loadPackages()} /> : null}
            <IconButton size="sm" icon="close" label={t('Back to the tabs')} tooltip={t('Back to the tabs')} onPress={() => set(tab, 'run')} />
          </Row>
        </Row>
      ) : null}
      {side === 'problems' ? <ProblemsTab t={t} actions={problemActions} run={act} /> : side === 'settings' ? <SettingsTab t={t} guarded={guarded} /> : side === 'packages' ? <PanelPackagesView t={t} actions={packageActions} /> : (
        /* Two short rows instead of one long strip: five tabs in Russian did not fit the narrow sidebar. */
        <Stack gap="none">
        <Tabs label={t('Flutter areas')} value={['run', 'build', 'tests'].includes(area) ? area : ''} onChange={changeTab}>
          <Tab value="run" label={t('Run')}><PanelRunTab configActions={configurationActions} t={t} act={act} selectConfiguration={(name) => { set(mode, ''); void selecting(() => pickConfiguration(name)) }} selectDevice={(id) => void selecting(() => pick(id))} openEditor={(name, entry) => openConfigurationEditor(name, entry, formFromEntry, read(launchText))} devices={{ t, guarded, enablePlatform: (platform) => void enablePlatform(platform), launchEmulator: (id) => void launchEmulator(id), loadImages: () => void guarded(async () => { const found = await rpc.request('flutter.androidImages', {}, { timeoutMs: 30000 }); set(avdImages, found.images); if (!found.images.some((image: { id: string }) => image.id === read(avdImage))) set(avdImage, found.images[0]?.id ?? ''); return null }), prepareAvd: () => void guarded(async () => { const reply = await rpc.request('flutter.prepareAvd', { workspaceId, name: read(avdName), image: read(avdImage) }); return typeof reply === 'string' ? reply : reply.message }), setGps: () => void guarded(async () => { const id = read(selected); const preset = read(gpsPreset); if (id && preset) { await rpc.request('flutter.setGps', { workspaceId, id, preset }); set(gpsPreset, null) } return null }) }} /></Tab>
          <Tab value="build" label={t('Build')}><PanelBuildTab t={t} actions={buildActions} /></Tab>
          <Tab value="tests" label={t('Tests')}><PanelTestsTab t={t} actions={testingActions} openFile={(file) => void openProblem(file)} /></Tab>
        </Tabs>
        <Tabs label={t('More areas')} value={['devtools', 'tools'].includes(area) ? area : ''} onChange={changeTab}>
          <Tab value="devtools" label="DevTools"><DevToolsTab t={t} workspaceId={workspaceId} openPage={(page) => page ? openDevTools(page) : act('openDevTools')} loadWidgetTree={devToolsActions.loadWidgetTree} openFile={(file) => void openProblem(file)} guarded={guarded} /></Tab>
          <Tab value="tools" label={t('Tools')}><ToolsTab t={t} run={act} packageActions={packageActions} loadSdkInfo={loadSdkInfo(rpc, () => generation, () => workspaceId, (value) => set(sdkInfoData, value), fail)} actions={toolsActions} workspaceId={workspaceId} /></Tab>
        </Tabs>
        </Stack>
      )}
    </Stack>
  )
}
