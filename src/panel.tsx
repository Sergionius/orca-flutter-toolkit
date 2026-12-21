// The worker owns session state. The panel only keeps transient UI choices for this workspace.
import {
  atom,
  Badge,
  Button,
  Callout,
  Checkbox,
  CodeView,
  Input,
  Link,
  Select,
  shell,
  Collapsible,
  Grid,
  Heading,
  IconButton,
  List,
  ListItem,
  Row,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Textarea,
  Tree,
  env,
  host,
  plugin as orcaPlugin,
  on,
  read,
  set,
  type IconName,
  type OrcaNode,
  type TreeItem
} from 'orca'
import { resolveLanguage, translate, type Language } from './i18n'
import { configurationFromForm, emptyForm, formFromEntry, type ConfigForm } from './config-form'
import type { PluginRequestOptions } from 'orca'

// The worker request names become a shared typed contract in Task 3. Until then, keep the
// untyped transport at this boundary while preserving strict checking for the panel itself.
const plugin = orcaPlugin as unknown as {
  request(name: string, input?: unknown, options?: PluginRequestOptions): Promise<Record<string, any>>
  on(event: string, handler: (payload: any) => void): { dispose(): void }
}

type Device = { id: string; name: string; platform: string; platformType?: string | null; emulatorId?: string | null }
type Emulator = { id: string; name: string; platform: string; platformType?: string | null }
type Build = { target: string; mode: string; state: string; logs: string[]; directory: string | null }
type Snapshot = {
  build?: Build | null
  workspaceId: string | null
  projects: string[]
  projectNames?: Record<string, string>
  packageName: string | null
  device: { id: string; name: string } | null
  configuration: string | null
  state: string
  progress?: string
  error?: string
  logs?: string[]
  canRerun?: boolean
  tests?: TestSnapshot | null
  logStream?: LogStream | null
  session: { title: string; device: string | null; mode: string; canReload: boolean } | null
}
type LaunchConfiguration = {
  name: string
  program?: string | null
  deviceId?: string | null
  flutterMode?: string | null
  preCommand: string | null
  request?: string | null
  cwd?: string | null
  preLaunchTask?: string | null
  toolArgs?: string[]
  args?: string[]
  env?: Record<string, string>
}
type LaunchListing = { workspaceId?: string; configurations?: LaunchConfiguration[]; selected?: string | null; text?: string | null }
// What the editor shows of the file it will change; `expected` goes back to the worker unchanged.
type Editor = {
  originalName: string | null
  form: ConfigForm
  expected: string | null
  preview: { text: string; jsonc: boolean; created: boolean; count: number; linked?: boolean; linkTarget?: string | null } | null
  removing: boolean
}
type Project = { platforms: string[]; extensions: string[] }
type SigningCheck = { platform: string; level: 'ok' | 'warning' | 'error' | 'unknown'; messages: string[] }
type TestNode = {
  key: string; kind: 'file' | 'group' | 'test'; name: string; fullName?: string; file: string; line: number | null
  state?: string; duration?: number | null; error?: string | null; stack?: string | null; prints?: { kind: string; text: string }[]
  skip?: boolean | string; children?: TestNode[]
}
type TestSnapshot = {
  state: string; files: TestNode[]; failed: string[]; logs: string[]
  summary: { total: number; passed: number; failed: number; skipped: number; running: number; time: number | null }
  coverage: { files: { path: string; lines: number; hit: number; percent: number | null }[]; lines: number; hit: number; percent: number | null } | null
  scope: { name: string | null; files: string[] | null; failed: number; coverage: boolean; device: string | null }
}
type PubPackage = { name: string; dev: boolean; current: string | null; upgradable: string | null; latest: string | null; update: string; discontinued: boolean; replacedBy: string | null; retracted: boolean; advisory: boolean }
type Problem = { severity: string; file: string; line: number; message: string; display: string }
type Localizations = { workspaceId: string; packageName: string; template: string | null; notice: string | null; locales: { file: string; locale: string; total: number; missing: string[]; error?: string }[] }

// DevTools routes in the order of the Dart-Code sidebar (mirrored in run.ts DEVTOOLS_PAGES).
// `needsSession`: greyed while nothing runs, as in the original.
const DEVTOOLS_PAGES: { id: string; title: string; icon: IconName; needsSession?: boolean }[] = [
  { id: 'inspector', title: 'Flutter Inspector', icon: 'search', needsSession: true },
  { id: 'performance', title: 'Performance', icon: 'activity' },
  { id: 'cpu-profiler', title: 'CPU Profiler', icon: 'gauge' },
  { id: 'memory', title: 'Memory', icon: 'database' },
  { id: 'network', title: 'Network', icon: 'globe' },
  { id: 'logging', title: 'Logging', icon: 'file-text', needsSession: true },
  { id: 'app-size', title: 'App Size', icon: 'package' },
  { id: 'deep-links', title: 'Deep Links', icon: 'link' },
  { id: 'dtd', title: 'DTD Tools', icon: 'settings' }
]

const status = atom('idle')
const progress = atom('')
const runError = atom('')
const logLines = atom<string[]>([])
const mode = atom('')
const build = atom<Build | null>(null)
const buildKind = atom('apk:debug')
// Signing checks by release target; a debug artifact has none.
const signing = atom<Record<string, { workspaceId: string | null; checks: SigningCheck[] }>>({})
const releaseTarget = (kind: string) => (kind.endsWith(':release') ? kind.split(':')[0] : '')
type BuildOption = { target: string; modes: string[] }
type BuildHistory = { target: string; mode: string; at: number; state: string; packageName: string | null; configuration: string | null; directory: string | null }[]
const targetLabel = (target: string, t: (text: string) => string): string => {
  switch (target) {
    case 'aab': return t('Android App Bundle')
    case 'ipa': return t('iOS IPA')
    case 'ios': return t('iOS app')
    case 'linux': return t('Linux')
    case 'windows': return t('Windows')
    default: return target === 'macos' ? 'macOS' : target
  }
}
const buildOptions = atom<BuildOption[] | null>(null)
const buildHistory = atom<BuildHistory>([])
const buildKindLabel = (kind: string, t: (text: string) => string) => {
  const [target, mode] = kind.split(':')
  return `${targetLabel(target, t)} · ${t(mode.charAt(0).toUpperCase() + mode.slice(1))}`
}
// Targets this host cannot build are not offered; the chosen kind falls back to the first one.
const availableKinds = (targets: BuildOption[]) => targets.flatMap((option) => option.modes.map((mode) => `${option.target}:${mode}`))
const building = () => ['building', 'cancelling'].includes(read(build)?.state ?? '')
const pending = atom(false)
const canRerun = atom(false)
const launchText = atom<string | null>(null)
const editing = atom<Editor | null>(null)
const tab = atom('run')
const lang = atom<Language>('en')
const settings = atom<Record<string, unknown> | null>(null)
const sdkPathDraft = atom('')
const problemLevel = atom('all')
const tests = atom<TestSnapshot | null>(null)
const testFiles = atom<string[]>([])
const coverageWanted = atom(false)
const testDevice = atom('')
const testSelected = atom<string | null>(null)
const testExpanded = atom<string[]>([])
const pub = atom<{ workspaceId: string | null; packages: PubPackage[] } | null>(null)
const localizations = atom<Localizations | null>(null)
const pubLoading = atom(false)
const pubSelected = atom<string | null>(null)
const pubAddName = atom('')
const pubAddDev = atom(false)

let workspaceId: string | null = null
let generation = 0
const packages = atom<string[] | null>(null)
const projectNames = atom<Record<string, string>>({})
const activePackage = atom<string | null>(null)
const devices = atom<Device[]>([])
const emulators = atom<Emulator[]>([])
const selected = atom<string | null>(null)
const gpsPreset = atom<string | null>(null)
const avdImages = atom<{ id: string; label: string }[] | null>(null)
const avdImage = atom('')
const avdName = atom('')
const nativeLogs = atom<{ workspaceId: string; id: string; source: string; lines: string[] } | null>(null)
const logSearch = atom('')
// Widget summary tree from the running app; a click on a node opens its source file.
type WidgetNode = { name: string; state?: string | null; file?: string | null; line?: number | null; column?: number | null; inside?: boolean; children?: WidgetNode[] }
type WidgetTreeData = { workspaceId: string | null; truncated: boolean; nodes: number; root: WidgetNode | null }
const widgetTree = atom<WidgetTreeData | null>(null)
const widgetSelected = atom<string | null>(null)
const widgetExpanded = atom<string[]>([])
type LogStream = { state: string; source: string; lines: string[]; dropped: number; error: string }
const logStream = atom<LogStream | null>(null)
type SdkInfo = { workspaceId: string; sdk: { frameworkVersion: string | null; channel: string | null; dartSdkVersion: string | null; devToolsVersion: string | null; flutterRoot: string | null } | null; fvm: { pinned: boolean; version: string | null; root: string | null } }
const sdkInfoData = atom<SdkInfo | null>(null)
const session = atom<Snapshot['session']>(null)
const project = atom<Project>({ platforms: [], extensions: [] })
const problems = atom<Problem[] | null>(null)
const configs = atom<LaunchConfiguration[]>([])
const configuration = atom<string | null>(null)
const result = atom<{ tone: 'success' | 'danger'; text: string } | null>(null)

// Every component reads the language it renders in, so a change redraws the whole panel.
// Outside a render it only reads the current value.
function useText() {
  const language = read(lang)
  return (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => translate(text, language, vars)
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
  set(session, snapshot.session ?? null)
  set(build, snapshot.build ?? null)
  set(status, snapshot.state)
  set(progress, snapshot.progress ?? '')
  set(runError, snapshot.error ?? '')
  set(logLines, snapshot.logs ?? [])
  set(canRerun, snapshot.canRerun === true)
  set(tests, snapshot.tests ?? null)
  set(logStream, snapshot.logStream ?? null)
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
const fallback = atom<{ message: string; externalUrl: string } | null>(null)

function panelAction(name: 'flutter.do' | 'flutter.openDevToolsPage', input: { id: string } | { page: string }) {
  const request = generation
  set(fallback, null)
  set(result, null)
  return guarded(async () => {
    const reply = await plugin.request(name, { ...input, workspaceId }, { timeoutMs: 120000 })
    if (request !== generation) return
    if (!reply.externalUrl) return reply.message
    set(fallback, { message: reply.message, externalUrl: reply.externalUrl })
  })
}

const act = (id: string) => panelAction('flutter.do', { id })

async function selecting(action: () => Promise<void>) {
  const request = generation
  set(pending, true)
  try { await action() } finally { if (request === generation) set(pending, false) }
}

// Platform types of the devices and emulators decide which "Enable <platform>" rows show (Dart-Code device_manager.ts).
async function refreshProject(): Promise<void> {
  const request = generation
  try {
    const types = [...read(devices).map((d) => d.platformType), ...read(emulators).map((e) => e.platformType)].filter(Boolean)
    const data = await plugin.request('flutter.project', { platformTypes: types }, { timeoutMs: 30000 })
    if (request === generation) set(project, data)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

async function refreshDevices(): Promise<void> {
  const request = generation
  try {
    const { devices: list, ...snapshot } = await plugin.request('flutter.devices', {}, { timeoutMs: 60000 })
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
    const { emulators: list } = await plugin.request('flutter.emulators', {}, { timeoutMs: 60000 })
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
    const found = await plugin.request('flutter.launchConfigurations', {}, { timeoutMs: 30000 })
    if (request !== generation) return
    applyLaunch(found)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

const pickConfiguration = (name: string) =>
  guarded(async () => {
    const message = (await plugin.request('flutter.selectConfiguration', { name, workspaceId }, { timeoutMs: 30000 })).message
    void refreshConfigurations()
    return message
  })

const pick = (id: string) =>
  guarded(async () => (await plugin.request('flutter.selectDevice', { id, workspaceId }, { timeoutMs: 60000 })).message)

// Starts the emulator or simulator, then looks for the new device while it boots.
const launchEmulator = (id: string) =>
  guarded(async () => {
    const message = (await plugin.request('flutter.launchEmulator', { id })).message
    const request = generation
    if (typeof setTimeout === 'function') for (const seconds of [15, 30, 60]) setTimeout(() => {
      if (request === generation && read(activePackage)) void refreshDevices()
    }, seconds * 1000)
    return message
  })

const enablePlatform = (platform: string) =>
  guarded(async () => (await plugin.request('flutter.enablePlatform', { platform })).message)

// A DevTools page opens in a browser tab inside Orca, connected to the running app.
const openDevTools = (page: string) => panelAction('flutter.openDevToolsPage', { page })

const analyze = () =>
  guarded(async () => {
    const t = useText()
    const request = generation
    set(problems, null)
    const found = await plugin.request('flutter.analyze', {}, { timeoutMs: 120000 })
    // The workspace or package changed meanwhile: its problems are not this panel's.
    if (request !== generation) return
    set(problems, found.problems)
    const count = found.problems.length
    return count === 0 ? t('No problems found.') : t('{count} problems.', { count })
  })

// Tests: the files of the package and the last run come from the worker; a run streams its tree back.
async function refreshTests(): Promise<void> {
  const request = generation
  try {
    const found = await plugin.request('flutter.tests', {}, { timeoutMs: 30000 })
    if (request !== generation || found.workspaceId !== workspaceId) return
    set(testFiles, found.files)
    if (found.run) set(tests, found.run)
  } catch (error) {
    if (request === generation) fail(error)
  }
}

const testScope = (node: TestNode): Record<string, unknown> =>
  node.kind === 'file' ? { files: [node.file] } : { files: [node.file], name: node.fullName ?? node.name }

// A device only applies to integration_test files; host tests never take one, so "Run all" leaves them out.
const startTests = (scope: { files?: string[] | null } & Record<string, unknown>) =>
  guarded(async () => {
    const device = scope.files?.some((file) => file.startsWith('integration_test/')) ? read(testDevice) : ''
    set(testExpanded, [])
    await plugin.request('flutter.startTests', { workspaceId, packageName: read(activePackage), scope, coverage: read(coverageWanted), device: device || null }, { timeoutMs: 60000 })
    return null
  })

const cancelTests = () =>
  guarded(async () => {
    await plugin.request('flutter.cancelTests', { workspaceId }, { timeoutMs: 30000 })
    return null
  })

// Packages: pub outdated in the worker; pub add/remove/upgrade run in a terminal, so the list is refreshed after them.
async function loadPackages(): Promise<void> {
  const request = generation
  set(pubLoading, true)
  try {
    // 120 s is the longest a panel request may wait; the worker stops earlier and reports why.
    const found = await plugin.request('flutter.pubOutdated', {}, { timeoutMs: 120000 })
    if (request !== generation || found.workspaceId !== workspaceId) return
    set(pub, found)
  } catch (error) {
    if (request === generation) fail(error)
  } finally {
    if (request === generation) set(pubLoading, false)
  }
}

const pubAction = (action: 'add' | 'remove' | 'upgrade' | 'major', names: string[], dev = false) =>
  guarded(async () => {
    const message = (await plugin.request('flutter.pub', { action, names, dev }, { timeoutMs: 30000 })).message
    for (const seconds of [6, 20]) setTimeout(() => { if (read(pub)) void loadPackages() }, seconds * 1000)
    return message
  })

// The targets of this host and the remembered builds, loaded with the Build tab.
async function loadBuildOptions(): Promise<void> {
  const request = generation
  try {
    const found = await plugin.request('flutter.buildOptions', {}, { timeoutMs: 30000 })
    if (request !== generation || found.workspaceId !== workspaceId) return
    set(buildOptions, found.targets)
    set(buildHistory, found.history)
    const kinds = availableKinds(found.targets)
    if (!kinds.includes(read(buildKind))) set(buildKind, kinds[0] ?? 'apk:debug')
  } catch (error) {
    if (request === generation) fail(error)
  }
}

// Warns before a store release build. Read-only on the worker; the result is kept per workspace and target.
async function loadSigning(kind: string): Promise<void> {
  const target = releaseTarget(kind)
  if (!target || read(signing)[target]) return
  const request = generation
  try {
    const found = await plugin.request('flutter.releaseChecks', { target, workspaceId }, { timeoutMs: 30000 })
    if (request !== generation || found.workspaceId !== workspaceId) return
    set(signing, { ...read(signing), [target]: found })
  } catch (error) {
    if (request === generation) fail(error)
  }
}

const openProblem = (file: string) =>
  guarded(async () => (await plugin.request('flutter.openFile', { path: file })).message)

async function loadSettings() {
  try {
    const { settings: values } = await host.call('settings.get', {})
    set(settings, values)
    set(sdkPathDraft, typeof values.flutterSdkPath === 'string' ? values.flutterSdkPath : '')
    set(lang, resolveLanguage(env.locale, values.panelLanguage))
  } catch (error) {
    set(settings, {})
    set(lang, resolveLanguage(env.locale, null))
    fail(error)
  }
}

async function loadWorkspace(rescan = false, name?: string) {
  const request = ++generation
  set(mode, '')
  set(buildKind, 'apk:debug')
  set(build, null)
  set(pending, false)
  set(editing, null)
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
    const data = name ? await plugin.request('flutter.selectPackage', { name, workspaceId }) : await plugin.request('flutter.context', { rescan })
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
  ctx.subscriptions.push(plugin.on('flutter.state', apply))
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
    set(widgetTree, null)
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
function Header() {
  const t = useText()
  const current = read(session)
  const state = read(status)
  const busy = !!current || read(pending) || building()
  const { needsDevice, start } = runTarget()
  const canReload = state === 'running' && current?.mode === 'debug' && current.canReload
  const message = read(result)
  const error = message?.tone === 'danger' ? message.text : read(runError)
  const job = read(build)
  const stateLabel = job?.state === 'cancelling' ? 'Cancelling' : building() ? 'Building' : state.charAt(0).toUpperCase() + state.slice(1)
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Heading>Flutter</Heading>
        <Badge tone={error ? 'danger' : building() ? 'warning' : state === 'running' ? 'success' : current ? 'warning' : 'neutral'}>{error ? t('Error') : t(stateLabel)}</Badge>
        <Row gap="none">
          {/* Two areas that are used less often live here: six tabs do not fit a narrow sidebar. */}
          <IconButton size="sm" icon="package" label={t('Packages')} tooltip={t('Packages')} variant={read(tab) === 'packages' ? 'solid' : 'ghost'} tone={read(tab) === 'packages' ? 'accent' : 'neutral'} onPress={() => { set(tab, 'packages'); if (!read(pub)) void loadPackages() }} />
          <IconButton size="sm" icon="warning" label={t('Problems')} tooltip={t('Problems')} variant={read(tab) === 'problems' ? 'solid' : 'ghost'} tone={read(tab) === 'problems' ? 'accent' : 'neutral'} onPress={() => set(tab, 'problems')} />
          <IconButton size="sm" icon="settings" label={t('Settings')} tooltip={t('Settings')} variant={read(tab) === 'settings' ? 'solid' : 'ghost'} tone={read(tab) === 'settings' ? 'accent' : 'neutral'} onPress={() => set(tab, 'settings')} />
          <IconButton size="sm" icon="refresh" tooltip={t('Refresh devices and configurations')} label={t('Refresh')} disabled={busy} onPress={() => void loadWorkspace(true)} />
        </Row>
      </Row>
      <Row gap="xs" wrap>
        <Button size="sm" icon="play" disabled={busy || needsDevice} onPress={start}>{t('Run')}</Button>
        <Button size="sm" variant="outline" icon="zap" disabled={!canReload} onPress={() => void act('hotReload')}>{t('Reload')}</Button>
        <Button size="sm" variant="outline" icon="refresh" disabled={!canReload} onPress={() => void act('hotRestart')}>{t('Restart')}</Button>
        <IconButton size="sm" tone="danger" icon="stop" label={t('Stop')} tooltip={t('Stop')} disabled={!current || state === 'stopping'} onPress={() => void act('stop')} />
      </Row>
      {read(pending) ? <Text muted>{t('Updating selection…')}</Text> : needsDevice ? <Text muted>{t('Select a device to run.')}</Text> : null}
      {current ? <Text muted truncate>{[current.device, current.mode, read(progress)].filter(Boolean).join(' · ')}</Text> : null}
      {building() ? <Text muted truncate>{t('Building {target} · {mode}', { target: job?.target.toUpperCase(), mode: job?.mode })}</Text> : null}
      {error ? <Text tone="danger">{error.split('\n')[0].slice(0, 180)}</Text> : message ? <Text muted size="xs" truncate>{message.text}</Text> : null}
      {error.length > 180 || error.includes('\n') ? <Collapsible title={t('Error details')}><Text size="xs">{error}</Text></Collapsible> : null}
    </Stack>
  )
}

function RunTab() {
  const t = useText()
  const current = read(session)
  const busy = !!current || read(pending) || building()
  const { config, configsList, choices, target, runMode } = runTarget()
  const logs = read(logLines)
  return (
    <Stack gap="sm">
      <ConfigEditor />
      <Row justify="between" align="center">
        <Text muted size="xs">{t('Configuration')}</Text>
        <Row gap="none">
          <IconButton size="sm" icon="add" label={t('New configuration')} tooltip={t('New configuration')} onPress={() => openEditor(null, null)} />
          <IconButton size="sm" icon="edit" label={t('Edit configurations')} tooltip={t('Edit configurations')} disabled={!read(configs).length} onPress={() => {
            const name = read(configuration)
            openEditor(name, read(configs).find((c) => c.name === name) ?? null)
          }} />
        </Row>
      </Row>
      <Select label={t('Configuration')} labelHidden value={config?.name ?? '__default__'} disabled={busy || !configsList.length}
        options={[{ value: '__default__', label: t('Default') }, ...configsList.map((c) => ({ value: c.name, label: c.name }))]}
        onChange={(v) => { set(mode, ''); void selecting(() => pickConfiguration(v === '__default__' ? '' : v)) }} />
      {config?.preCommand ? <Stack gap="none"><Text tone="warning" size="xs">{t('Before run: {command}', { command: config.preCommand })}</Text><Text muted size="xs">{t('Pre-launch tasks stop after 10 minutes.')}</Text></Stack> : null}
      <Select label={t('Device')} value={target ?? ''} disabled={busy || !!config?.deviceId || !choices.length} placeholder={t('Select device')}
        options={choices.length ? choices : [{ value: 'none', label: t('No device'), disabled: true }]} onChange={(v) => void selecting(() => pick(v))} />
      <Select label={t('Mode')} value={runMode} disabled={busy} options={['debug', 'profile', 'release'].map((v) => ({ value: v, label: t(v.charAt(0).toUpperCase() + v.slice(1)) }))} onChange={(v) => set(mode, v)} />
      <Row gap="xs" wrap>
        <Button size="sm" variant="outline" icon="link" disabled={busy} onPress={() => void act('attach')}>{t('Attach')}</Button>
        <Button size="sm" variant="outline" icon="refresh" disabled={busy || !read(canRerun)} onPress={() => void act('rerun')}>{t('Rerun')}</Button>
      </Row>
      {logs.length ? <Collapsible title={t('Run output')} defaultOpen><Text size="xs">{logs.join('\n').slice(-10000)}</Text></Collapsible> : null}
      <Collapsible title={t('Emulators and platforms')}><Devices /></Collapsible>
    </Stack>
  )
}

function openEditor(originalName: string | null, entry: LaunchConfiguration | null): void {
  set(editing, { originalName, form: formFromEntry(entry), expected: read(launchText), preview: null, removing: false })
}

// Edits .vscode/launch.json through the worker: the person sees the resulting file before it is written.
function ConfigEditor() {
  const t = useText()
  const state = read(editing)
  if (!state) return null
  const { originalName, form, preview, removing } = state
  const change = (patch: Partial<Editor>) => set(editing, { ...state, ...patch })
  const field = (key: keyof ConfigForm) => (value: string) => change({ form: { ...form, [key]: value }, preview: null })
  const request = (dryRun: boolean) => plugin.request('flutter.writeLaunchConfiguration', {
    workspaceId, expected: state.expected, originalName,
    ...(removing ? { remove: true } : { configuration: configurationFromForm(form) }),
    dryRun, acceptReformat: !dryRun
  }, { timeoutMs: 30000 })
  const showChanges = () => void guarded(async () => {
    const result = await request(true)
    if (read(editing) === state) change({ preview: result as Editor['preview'] })
    return null
  })
  const write = () => void guarded(async () => {
    const result = await request(false)
    // The file changed even if the editor closed meanwhile: the listing follows it either way.
    applyLaunch(result)
    if (read(editing) !== state) return
    set(editing, null)
    return result.message
  })
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Heading level={3}>{removing ? t('Remove configuration') : originalName ? t('Edit configuration') : t('New configuration')}</Heading>
        <IconButton size="sm" icon="close" label={t('Cancel')} onPress={() => set(editing, null)} />
      </Row>
      {removing ? <Text tone="warning">{t('Remove "{name}" from launch.json. Show the changes, then write.', { name: originalName })}</Text> : (
        <Stack gap="xs">
          <Input label={t('Name')} value={form.name} invalid={!form.name.trim()} onChange={field('name')} />
          <Input label={t('Entry point')} placeholder="lib/main.dart" value={form.program} onChange={field('program')} />
          <Select label={t('Mode')} value={form.flutterMode || 'default'} options={[{ value: 'default', label: t('Default') }, { value: 'debug', label: t('Debug') }, { value: 'profile', label: t('Profile') }, { value: 'release', label: t('Release') }]} onChange={(v) => field('flutterMode')(v === 'default' ? '' : v)} />
          <Select label={t('Request')} value={form.request} options={[{ value: 'launch', label: t('Launch the app') }, { value: 'attach', label: t('Attach to a running app') }]} onChange={field('request')} />
          <Input label={t('Device for this configuration')} placeholder={t('Any device id, or empty for the selected device')} value={form.deviceId} onChange={field('deviceId')} />
          <Input label={t('Working directory')} placeholder="." value={form.cwd} onChange={field('cwd')} />
          <Input label={t('Pre-launch task')} placeholder={t('Label of a task in tasks.json')} value={form.preLaunchTask} onChange={field('preLaunchTask')} />
          <Textarea label={t('Flutter arguments')} rows={3} placeholder={t('One argument per line, for example --flavor')} value={form.toolArgs} onChange={field('toolArgs')} />
          <Textarea label={t('App arguments')} rows={3} placeholder={t('One per line, for example --dart-define=KEY=value')} value={form.args} onChange={field('args')} />
          <Textarea label={t('Environment')} rows={3} placeholder={t('KEY=value per line. Stored in plain text.')} value={form.env} onChange={field('env')} />
          <Row gap="xs" wrap>
            <Button size="sm" variant="outline" icon="add" onPress={() => openEditor(null, null)}>{t('New')}</Button>
            <Button size="sm" variant="outline" icon="copy" onPress={() => change({ originalName: null, form: { ...form, name: `${form.name} ${t('copy')}` }, preview: null })}>{t('Duplicate')}</Button>
            {originalName ? <Button size="sm" variant="outline" tone="danger" icon="delete" onPress={() => change({ removing: true, preview: null })}>{t('Remove')}</Button> : null}
          </Row>
        </Stack>
      )}
      <Row gap="xs">
        <Button size="sm" variant="outline" icon="search" onPress={showChanges}>{t('Show changes')}</Button>
        <Button size="sm" icon="check" disabled={!preview} onPress={write}>{t('Write file')}</Button>
      </Row>
      {preview ? (
        <Stack gap="none">
          {preview.created ? <Text tone="warning" size="xs">{t('The file will be created.')}</Text> : null}
          {preview.jsonc ? <Text tone="warning" size="xs">{t('Comments and trailing commas in launch.json will be removed.')}</Text> : null}
          {preview.linked ? <Text tone="warning" size="xs">{t('launch.json is a symbolic link; its target is the file that changes: {path}', { path: preview.linkTarget ?? '' })}</Text> : null}
          <Text muted size="xs">{t('{count} configurations will remain in the file.', { count: preview.count })}</Text>
          <CodeView code={preview.text} language="json" label={t('launch.json after the change')} maxHeight="lg" />
        </Stack>
      ) : <Text muted size="xs">{t('Show the changes before writing.')}</Text>}
    </Stack>
  )
}

// The test tree: files, groups and tests in reporter order, with results as the run reports them.
type Tally = { total: number; passed: number; failed: number; skipped: number; running: number }

function tally(node: TestNode): Tally {
  const count: Tally = { total: 0, passed: 0, failed: 0, skipped: 0, running: 0 }
  const visit = (item: TestNode) => {
    if (item.kind === 'test') {
      count.total++
      if (item.state === 'passed') count.passed++
      else if (item.state === 'failed' || item.state === 'error') count.failed++
      else if (item.state === 'skipped') count.skipped++
      else count.running++
    }
    for (const child of item.children ?? []) visit(child)
  }
  visit(node)
  return count
}

const findNode = (nodes: TestNode[], key: string | null): TestNode | null => {
  for (const node of nodes) {
    if (node.key === key) return node
    const nested = findNode(node.children ?? [], key)
    if (nested) return nested
  }
  return null
}

const groupKeys = (nodes: TestNode[]): string[] => nodes.flatMap((node) => (node.children?.length ? [node.key, ...groupKeys(node.children)] : []))

function testTreeItems(nodes: TestNode[], t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string, prefix = ''): TreeItem[] {
  return nodes.map((node) => {
    // Test names carry their group prefix; inside the tree the prefix is already above them.
    const label = node.kind === 'test' && prefix && node.name.startsWith(`${prefix} `) ? node.name.slice(prefix.length + 1) : node.name
    if (node.kind === 'test') {
      const state = node.state === 'failed' || node.state === 'error' ? 'failed' : node.state ?? 'running'
      const icon = state === 'passed' ? 'check' : state === 'failed' ? 'error' : state === 'skipped' ? 'next' : 'activity'
      return { key: node.key, label, icon, description: [state, node.duration != null ? `${node.duration} ms` : null].filter(Boolean).join(' · ') }
    }
    const count = tally(node)
    return {
      key: node.key, label, icon: node.kind === 'file' ? 'file' : 'branch',
      description: `${count.passed}/${count.total}${count.running ? ` · ${t('{count} running', { count: count.running })}` : ''}`,
      children: testTreeItems(node.children ?? [], t, node.fullName ?? `${prefix} ${node.name}`.trim())
    }
  })
}

function TestsTab() {
  const t = useText()
  const run = read(tests)
  const running = run?.state === 'running' || run?.state === 'cancelling'
  const files = read(testFiles)
  const selected = findNode(run?.files ?? [], read(testSelected))
  const integration = files.filter((file) => file.startsWith('integration_test/'))
  const host = files.filter((file) => !file.startsWith('integration_test/'))
  const summary = run?.summary
  const tree = run?.files ?? []
  return (
    <Stack gap="sm">
      <Row gap="xs" wrap>
        <Button size="sm" icon="play" disabled={running || !host.length} onPress={() => void startTests({ files: host })}>{integration.length ? t('Run host tests') : t('Run all tests')}</Button>
        {integration.length ? <Button size="sm" variant="outline" icon="rocket" disabled={running || !read(testDevice)} tooltip={read(testDevice) ? undefined : t('Select a device for integration tests')} onPress={() => void startTests({ files: integration })}>{t('Run integration tests')}</Button> : null}
        {run?.failed.length ? <Button size="sm" variant="outline" icon="refresh" disabled={running} onPress={() => void startTests({ failed: run.failed })}>{t('Rerun failed')}</Button> : null}
        {running ? <Button size="sm" variant="outline" icon="stop" disabled={run.state === 'cancelling'} onPress={() => void cancelTests()}>{t('Cancel')}</Button> : null}
      </Row>
      <Checkbox label={t('Collect coverage')} checked={read(coverageWanted)} disabled={running} onChange={(v) => set(coverageWanted, v)} />
      {integration.length ? <Select label={t('Device for integration tests')} value={read(testDevice)} disabled={running} placeholder={t('Select device')}
        options={read(devices).map((d) => ({ value: d.id, label: d.name }))} onChange={(v) => set(testDevice, v)} /> : null}
      {summary ? (
        <Text muted size="xs">{t('{passed} passed · {failed} failed · {skipped} skipped · {total} tests', summary)}{run?.scope.name ? ` · ${t('filtered by “{name}”', { name: run.scope.name })}` : ''}{run?.scope.files?.length ? ` · ${run.scope.files.join(', ')}` : ''}</Text>
      ) : files.length ? <Text muted size="xs">{t('{count} test files. Run them to see the tree.', { count: files.length })}</Text> : <Text muted size="xs">{t('No test files found under test/ or integration_test/.')}</Text>}
      {tree.length ? (
        <Tree label={t('Tests')} items={testTreeItems(tree, t)} selected={read(testSelected) ?? undefined} expanded={read(testExpanded).length ? read(testExpanded) : groupKeys(tree)}
          onSelect={(item) => set(testSelected, item.key)} onToggle={(item) => set(testExpanded, item.expanded ? [...read(testExpanded), item.key] : read(testExpanded).filter((key) => key !== item.key))}
          onAction={(item) => { const node = findNode(tree, item.key); if (node) void openProblem(node.file) }} />
      ) : null}
      {selected && selected.kind === 'test' ? (
        <Collapsible title={t('Selected test')} defaultOpen>
          <Stack gap="none">
            <Text weight="semibold" size="xs">{selected.name}</Text>
            <Text muted size="xs">{t(selected.state ?? 'running')}{selected.file ? ` · ${selected.file}${selected.line ? `:${selected.line}` : ''}` : ''}</Text>
            {selected.skip ? <Text muted size="xs">{t('Skipped')}{typeof selected.skip === 'string' ? `: ${selected.skip}` : ''}</Text> : null}
            {selected.error ? <Text tone="danger" size="xs">{selected.error}</Text> : null}
            {selected.stack ? <Text size="xs">{selected.stack}</Text> : null}
            {selected.prints?.map((entry, i) => <Text key={i} size="xs" tone={entry.kind === 'error' ? 'danger' : 'neutral'}>{entry.text}</Text>)}
            <Row gap="xs">
              <Button size="sm" variant="outline" icon="play" disabled={running} onPress={() => void startTests(testScope(selected))}>{t('Run this test')}</Button>
              <Button size="sm" variant="outline" icon="open-external" onPress={() => void openProblem(selected.file)}>{t('Open file')}</Button>
            </Row>
          </Stack>
        </Collapsible>
      ) : null}
      {run?.coverage ? (
        <Collapsible title={t('Coverage') + (run.coverage.percent != null ? ` ${run.coverage.percent}%` : '')}>
          <Stack gap="none">
            <Text muted size="xs">{t('{hit} of {lines} lines covered', { hit: run.coverage.hit, lines: run.coverage.lines })}</Text>
            <List label={t('Coverage by file')}>
              {run.coverage.files.map((file) => (
                <ListItem key={file.path} title={file.path} description={file.percent == null ? t('No data') : `${file.percent}% · ${file.hit}/${file.lines}`} onPress={() => void openProblem(file.path)} />
              ))}
            </List>
          </Stack>
        </Collapsible>
      ) : null}
      {run?.logs.length ? <Collapsible title={t('Test output')}><Text size="xs">{run.logs.join('\n')}</Text></Collapsible> : null}
    </Stack>
  )
}

// Dependencies from pub outdated; changing them runs pub in a terminal and refreshes the list afterwards.
function PackagesView() {
  const t = useText()
  const list = read(pub)?.packages ?? []
  const selected = list.find((p) => p.name === read(pubSelected)) ?? null
  const busy = read(pubLoading)
  const icon = (p: PubPackage) => p.update === 'compatible' ? 'upload' : p.update === 'major' ? 'warning' : p.update === 'unlockable' ? 'download' : p.update === 'blocked' ? 'info' : 'check'
  const describe = (p: PubPackage) => {
    const versions = p.current ? (p.latest && p.latest !== p.current ? `${p.current} → ${p.latest}` : p.current) : t('not in the lockfile yet')
    const notes = [p.dev ? t('dev') : null, p.discontinued ? t('discontinued') : null, p.retracted ? t('retracted') : null, p.advisory ? t('security advisory') : null].filter(Boolean)
    return [versions, notes.join(', ')].filter(Boolean).join(' · ')
  }
  return (
    <Stack gap="sm">
      <List label={t('Packages')}>
        {list.map((p) => (
          <ListItem key={p.name} icon={icon(p)} title={p.name} description={describe(p)} current={p.name === read(pubSelected)} onPress={() => set(pubSelected, p.name)} />
        ))}
      </List>
      {selected ? (
        <Stack gap="none">
          <Text weight="semibold" size="xs">{selected.name}</Text>
          <Text muted size="xs">{selected.update === 'compatible' ? t('update: compatible') : selected.update === 'major' ? t('update: major') : selected.update === 'unlockable' ? t('update: unlockable') : selected.update === 'blocked' ? t('update: blocked') : t('up to date')}</Text>
          <Row gap="xs" wrap>
            {selected.update === 'compatible' || selected.update === 'unlockable' ? <Button size="sm" icon="upload" disabled={busy} onPress={() => void pubAction('upgrade', [selected.name])}>{t('Upgrade')}</Button> : null}
            {selected.update === 'major' ? <Button size="sm" variant="outline" icon="upload" disabled={busy} onPress={() => void pubAction('major', [selected.name])}>{t('Upgrade to latest major')}</Button> : null}
            <Button size="sm" variant="outline" tone="danger" icon="delete" disabled={busy} onPress={() => void pubAction('remove', [selected.name])}>{t('Remove')}</Button>
            <Link onPress={() => void shell.openExternal(`https://pub.dev/packages/${selected.name}`)}>pub.dev</Link>
            <Link onPress={() => void shell.openExternal(`https://pub.dev/packages/${selected.name}/changelog`)}>{t('Changelog')}</Link>
          </Row>
        </Stack>
      ) : null}
      <Row gap="xs" align="end">
        <Input label={t('Add a package')} labelHidden placeholder="package_name" value={read(pubAddName)} disabled={busy} onChange={(v) => set(pubAddName, v)} />
        <IconButton size="sm" icon="add" label={t('Add')} tooltip={t('Add')} disabled={busy || !/^[a-z_][a-z0-9_]*$/.test(read(pubAddName))} onPress={() => { void pubAction('add', [read(pubAddName)], read(pubAddDev)); set(pubAddName, '') }} />
      </Row>
      <Checkbox label={t('Add as a dev dependency')} checked={read(pubAddDev)} onChange={(v) => set(pubAddDev, v)} />
      <Text muted size="xs">{t('pub runs in a terminal; the list refreshes after it finishes.')}</Text>
    </Stack>
  )
}

function BuildTab() {
  const t = useText()
  const job = read(build)
  const locked = building() || !!read(session) || read(pending)
  const [target, buildMode] = read(buildKind).split(':')
  const kinds = availableKinds(read(buildOptions) ?? [{ target: 'apk', modes: ['debug', 'release'] }])
  const history = read(buildHistory)
  return (
    <Stack gap="sm">
      <Select label={t('Artifact')} disabled={locked || !read(buildOptions)} value={kinds.includes(read(buildKind)) ? read(buildKind) : kinds[0]}
        onChange={(v) => { set(buildKind, v); void loadSigning(v) }} options={kinds.map((kind) => ({ value: kind, label: buildKindLabel(kind, t) }))} />
      <Text muted size="xs">{read(session) ? t('Stop the running app.') : t('Uses the selected configuration. Local only, no upload.')}</Text>
      {read(configs).find((c) => c.name === read(configuration))?.preCommand ? <Stack gap="none"><Text tone="warning" size="xs">{t('Before build: {command}', { command: read(configs).find((c) => c.name === read(configuration))?.preCommand })}</Text><Text muted size="xs">{t('Pre-launch tasks stop after 10 minutes.')}</Text></Stack> : null}
      {(read(signing)[releaseTarget(read(buildKind))]?.checks ?? []).map((check) => (
        <Callout key={check.platform} tone={check.level === 'ok' ? 'success' : check.level === 'error' ? 'danger' : 'warning'} icon={check.level === 'ok' ? 'check' : 'warning'}
          title={check.platform === 'ios' ? t('iOS signing') : t('Android release signing')}>
          <Stack gap="none">
            {check.messages.map((message) => <Text key={message} size="xs">{message}</Text>)}
          </Stack>
        </Callout>
      ))}
      {releaseTarget(read(buildKind)) ? <Text muted size="xs">{t('These checks warn before a store release; they do not prove that the artifact can be published.')}</Text> : null}
      <Row gap="xs">
        <Button icon="hammer" disabled={locked || !read(buildOptions)} onPress={() => void guarded(async () => {
          await plugin.request('flutter.build', { workspaceId, packageName: read(activePackage), configuration: read(configuration), target, mode: buildMode })
        })}>{t('Start build')}</Button>
        {building() ? <Button variant="outline" disabled={job?.state === 'cancelling'} onPress={() => void guarded(async () => {
          await plugin.request('flutter.cancelBuild', { workspaceId })
        })}>{t('Cancel')}</Button> : null}
      </Row>
      {job?.directory ? <Text tone="success">{job.directory}</Text> : null}
      {job?.logs.length ? <Text size="xs" tone={job.state === 'failed' ? 'danger' : 'neutral'}>{job.logs.join('\n').slice(-6500)}</Text> : null}
      <Button size="sm" variant="outline" onPress={() => void loadBuildOptions()}>{t('Refresh build history')}</Button>
      {history.length ? (
        <Collapsible title={t('Recent builds')}>
          <List label={t('Recent builds')}>
            {history.map((item) => (
              <ListItem key={`${item.target}:${item.mode}:${item.packageName}`} icon={item.state === 'success' ? 'check' : item.state === 'failed' ? 'error' : 'info'}
                title={buildKindLabel(`${item.target}:${item.mode}`, t)}
                description={`${t(item.state)} · ${new Date(item.at).toLocaleString()} · ${item.configuration ?? t('Default')}${item.directory ? ` · ${item.directory}` : ''}`}
                onPress={() => { if (kinds.includes(`${item.target}:${item.mode}`)) { set(buildKind, `${item.target}:${item.mode}`); void loadSigning(`${item.target}:${item.mode}`) } }} />
            ))}
          </List>
          {history.filter((item) => item.directory && item.state === 'success').map((item) => (
            <Button key={`${item.target}:${item.mode}:${item.packageName}`} size="sm" variant="outline" onPress={() => void guarded(async () => {
              const reply = await plugin.request('flutter.openBuildDirectory', { workspaceId, packageName: read(activePackage), target: item.target, mode: item.mode })
              return reply.message
            })}>{t('Open build folder')}: {buildKindLabel(`${item.target}:${item.mode}`, t)}</Button>
          ))}
          <Text muted size="xs">{t('Selecting a past build does not start it. Repeat uses the current configuration.')}</Text>
        </Collapsible>
      ) : null}
    </Stack>
  )
}

function Devices() {
  const t = useText()
  const list = read(devices)
  const { platforms } = read(project)
  // As in the Dart-Code device picker: emulators that are not already running, as "Offline Emulators".
  const running = new Set(list.map((d) => d.emulatorId).filter(Boolean))
  const offline = read(emulators).filter((e) => !running.has(e.id))
  const chosen = list.find((d) => d.id === read(selected))
  const gpsCandidate = chosen && ((chosen.platformType === 'android' && /^emulator-[0-9]+$/.test(chosen.id)) ||
    (chosen.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(chosen.id)))
  return (
    <Stack gap="xs">
      {!offline.length && !platforms.length && !gpsCandidate ? <Text muted>{t('No additional devices')}</Text> : null}
      <Collapsible title={t('Android system images')}>
        <Button size="sm" variant="outline" onPress={() => void guarded(async () => {
          const request = generation
          const found = await plugin.request('flutter.androidImages', {}, { timeoutMs: 30000 })
          if (request === generation && found.workspaceId === workspaceId) {
            set(avdImages, found.images)
            if (!found.images.some((image: { id: string }) => image.id === read(avdImage))) set(avdImage, found.images[0]?.id ?? '')
          }
        })}>{t('List installed images')}</Button>
        {read(avdImages) !== null ? <Stack gap="xs">
          {!read(avdImages)?.length ? <Text muted size="xs">{t('No installed Android system images.')}</Text> : null}
          <List label={t('Android system images')}>
            {(read(avdImages) ?? []).map((image) => <ListItem key={image.id} title={image.label} description={image.id === read(avdImage) ? t('Selected') : ''} onPress={() => set(avdImage, image.id)} />)}
          </List>
          <Input label={t('New emulator name')} value={read(avdName)} onChange={(v) => set(avdName, v)} />
          <Text muted size="xs">{t('The command is typed but not run. Review it and press Enter in the terminal to create the AVD; nothing is downloaded.')}</Text>
          <Button size="sm" disabled={!read(avdImage) || !/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(read(avdName))} onPress={() => void guarded(async () => {
            const reply = await plugin.request('flutter.prepareAvd', { workspaceId, name: read(avdName), image: read(avdImage) })
            return reply.message
          })}>{t('Prepare AVD creation')}</Button>
        </Stack> : null}
      </Collapsible>
      {gpsCandidate ? <Collapsible title={t('Emulator GPS')}>
        <Text muted size="xs">{t('Select a preset, then confirm. Physical devices are refused.')}</Text>
        <Row gap="xs">
          <Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'cupertino')}>Cupertino</Button>
          <Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'london')}>London</Button>
        </Row>
        {read(gpsPreset) ? <Text size="xs">{t('Location')}: {read(gpsPreset) === 'cupertino' ? 'Cupertino (37.3349, -122.009)' : read(gpsPreset) === 'london' ? 'London (51.5074, -0.1278)' : t('Clear simulated location')}</Text> : null}
        {chosen?.platformType === 'ios' ? <Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'clear')}>{t('Clear simulated location')}</Button> : null}
        <Button disabled={!read(gpsPreset)} onPress={() => void guarded(async () => {
          const id = read(selected)
          const preset = read(gpsPreset)
          if (!id || !preset) return
          await plugin.request('flutter.setGps', { workspaceId, id, preset })
          set(gpsPreset, null)
        })}>{t('Set GPS on selected emulator')}</Button>
      </Collapsible> : null}
      <List label={t('Platforms')}>
        {platforms.map((p) => (
          <ListItem key={p} title={t('Enable {platform} for this project', { platform: p })} onPress={() => void enablePlatform(p)} />
        ))}
      </List>
      {offline.length > 0 ? (
        <>
          <Text muted size="xs">{t('Offline Emulators')}</Text>
          <List label={t('Offline Emulators')}>
            {offline.map((e) => (
              <ListItem key={e.id} icon="play" title={e.name} description={e.platform} onPress={() => void launchEmulator(e.id)} />
            ))}
          </List>
        </>
      ) : null}
    </Stack>
  )
}

function DevToolsTab() {
  const t = useText()
  const link = read(fallback)
  const running = read(session) !== null
  const { extensions } = read(project)
  const tree = read(widgetTree)?.workspaceId === workspaceId ? read(widgetTree) : null
  const details = tree?.root ? findWidgetNode(tree.root, read(widgetSelected) ?? '') : null
  const detailsFile = details?.file ?? null
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Heading>DevTools</Heading>
        <IconButton icon="open-external" label={t('Open DevTools in the browser')} onPress={() => void act('openDevTools')} />
      </Row>
      {link ? (
        <Stack gap="xs">
          <Text muted>{link.message}</Text>
          <Button icon="open-external" onPress={() => void guarded(async () => {
            const { opened } = await shell.openExternal(link.externalUrl)
            if (opened && read(fallback)?.externalUrl === link.externalUrl) set(fallback, null)
          })}>{t('Open in browser')}</Button>
        </Stack>
      ) : null}
      <Grid columns={2} gap="xs">
        {[0, 1].map((column) => (
          <List key={column} label={column === 0 ? t('DevTools pages') : t('More DevTools pages')}>
            {DEVTOOLS_PAGES.filter((_, i) => i % 2 === column).map((p) => (
              <ListItem
                key={p.id}
                icon={p.icon}
                title={p.title}
                disabled={p.needsSession && !running}
                onPress={() => void openDevTools(p.id)}
              />
            ))}
          </List>
        ))}
      </Grid>
      <Collapsible title={t('Widget tree')}>
        <Text muted size="xs">{t('Read-only summary from the running app. Opening a node shows its source.')}</Text>
        <Button size="sm" variant="outline" disabled={!running} onPress={() => void guarded(async () => {
          const request = generation
          const found = await plugin.request('flutter.widgetTree', { workspaceId }, { timeoutMs: 60000 })
          if (request === generation && found.workspaceId === workspaceId) {
            set(widgetTree, found)
            set(widgetExpanded, found.root ? widgetGroupKeys(found.root) : [])
            set(widgetSelected, null)
          }
        })}>{t('Load widget tree')}</Button>
        {tree?.root ? <Stack gap="none">
          <Text muted size="xs">{t('{count} nodes', { count: tree.nodes })}{tree.truncated ? ` · ${t('Truncated')}` : ''}</Text>
          <Tree label={t('Widget tree')} items={[widgetTreeRows(tree.root)]} selected={read(widgetSelected) ?? undefined} expanded={read(widgetExpanded).length ? read(widgetExpanded) : widgetGroupKeys(tree.root)}
            onSelect={(item) => set(widgetSelected, item.key)} onToggle={(item) => set(widgetExpanded, item.expanded ? [...read(widgetExpanded), item.key] : read(widgetExpanded).filter((key) => key !== item.key))}
            onAction={(item) => { const node = findWidgetNode(tree.root, item.key); if (node?.file) void openProblem(node.file) }} />
          {details ? <Stack gap="none">
            <Text weight="semibold" size="xs">{details.name}{details.state ? ` · ${details.state}` : ''}</Text>
            {detailsFile ? <Text muted size="xs">{detailsFile}{details.line ? `:${details.line}` : ''}</Text> : null}
            {detailsFile && details.inside ? <Button size="sm" variant="outline" icon="open-external" onPress={() => void openProblem(detailsFile)}>{t('Open source')}</Button> : null}
            {detailsFile && !details.inside ? <Text muted size="xs">{t('Source outside this workspace.')}</Text> : null}
          </Stack> : null}
        </Stack> : null}
      </Collapsible>
      {extensions.length > 0 ? (
        <>
          <Heading>{t('DevTools Extensions')}</Heading>
          <List label={t('DevTools Extensions')}>
            {extensions.map((name) => (
              <ListItem key={name} icon="puzzle" title={name} disabled={!running} onPress={() => void openDevTools(`${name}_ext`)} />
            ))}
          </List>
        </>
      ) : null}
    </Stack>
  )
}

// Widget tree rows mirror the test tree: stable index-path keys, source location as the description.
function widgetTreeRows(node: WidgetNode, path: number[] = []): TreeItem {
  const key = `w${path.join('.')}`
  const where = node.file ? `${node.file.split(/[\\/]/).pop()}${node.line ? `:${node.line}` : ''}` : ''
  return {
    key,
    label: node.name,
    description: [node.state, where].filter(Boolean).join(' · ') || undefined,
    icon: node.children?.length ? 'branch' : 'file',
    children: (node.children ?? []).map((child, i) => widgetTreeRows(child, [...path, i]))
  }
}

function findWidgetNode(node: WidgetNode | null, key: string, path: number[] = []): WidgetNode | null {
  if (!node) return null
  if (`w${path.join('.')}` === key) return node
  for (const [i, child] of (node.children ?? []).entries()) {
    const found = findWidgetNode(child, key, [...path, i])
    if (found) return found
  }
  return null
}

// The top two levels are expanded by default; the rest stays collapsed to keep the panel narrow.
function widgetGroupKeys(node: WidgetNode, path: number[] = [], depth = 0): string[] {
  const children = node.children ?? []
  return children.length && depth < 2 ? [`w${path.join('.')}`, ...children.flatMap((child, i) => widgetGroupKeys(child, [...path, i], depth + 1))] : []
}

type Tool = { id: string; title: string; icon: IconName }

// What the Dart-Code extension spreads over the debug toolbar, the palette and the Problems, Testing and
// Dependencies views. Orca has none of those, so they are grouped here, collapsed, under the Tools tab.
const TOOL_GROUPS: { title: string; tools: Tool[] }[] = [
  {
    title: 'Debug',
    tools: [
      { id: 'inspectWidget', title: 'Inspect Widget', icon: 'search' },
      { id: 'cancelInspectWidget', title: 'Cancel Inspect', icon: 'close' },
      { id: 'debugPaint', title: 'Debug Paint', icon: 'edit' },
      { id: 'repaintRainbow', title: 'Repaint Rainbow', icon: 'edit' },
      { id: 'slowAnimations', title: 'Slow Animations', icon: 'pause' },
      { id: 'debugBanner', title: 'Debug Banner', icon: 'flag' },
      { id: 'paintBaselines', title: 'Baselines', icon: 'code' },
      { id: 'performanceOverlay', title: 'Perf Overlay', icon: 'activity' },
      { id: 'overridePlatform', title: 'Platform', icon: 'layers' },
      { id: 'toggleBrightness', title: 'Brightness', icon: 'star' },
      { id: 'screenshot', title: 'Screenshot', icon: 'download' },
      { id: 'dumpWidgets', title: 'Widget Tree', icon: 'file-text' },
      { id: 'dumpRenderTree', title: 'Render Tree', icon: 'file-text' }
    ]
  },
  {
    title: 'Project',
    tools: [
      { id: 'pubGet', title: 'Pub Get', icon: 'download' },
      { id: 'pubGetAll', title: 'Pub Get (all)', icon: 'download' },
      { id: 'pubUpgrade', title: 'Pub Upgrade', icon: 'upload' },
      { id: 'pubOutdated', title: 'Pub Outdated', icon: 'info' },
      { id: 'pubAdd', title: 'Pub Add', icon: 'add' },
      { id: 'pubAddDev', title: 'Pub Add (dev)', icon: 'add' },
      { id: 'buildRunner', title: 'build_runner', icon: 'hammer' },
      { id: 'genL10n', title: 'Gen L10n', icon: 'globe' },
      { id: 'clean', title: 'Clean', icon: 'delete' },
      { id: 'cleanAll', title: 'Clean (all)', icon: 'delete' },
      { id: 'dartdoc', title: 'Dart Doc', icon: 'book' }
    ]
  },
  {
    title: 'Tests',
    tools: [
      { id: 'test', title: 'Run Tests', icon: 'check' },
      { id: 'testCoverage', title: 'Coverage', icon: 'gauge' }
    ]
  },
  {
    title: 'SDK',
    tools: [
      { id: 'createProject', title: 'Create Project', icon: 'add' },
      { id: 'doctor', title: 'Flutter Doctor', icon: 'check' },
      { id: 'upgrade', title: 'Flutter Upgrade', icon: 'download' },
      { id: 'widgetPreview', title: 'Widget Preview', icon: 'layers' },
      { id: 'openInXcode', title: 'Open in Xcode', icon: 'code' },
      { id: 'openInAndroidStudio', title: 'Open in Android Studio', icon: 'code' },
      { id: 'copyVmServiceUri', title: 'Copy VM URI', icon: 'copy' },
      { id: 'copyDtdUri', title: 'Copy DTD URI', icon: 'copy' }
    ]
  }
]

// Two columns, like the DevTools pages above.
function ToolList({ tools }: { tools: Tool[] }) {
  const t = useText()
  return (
    <Grid columns={2} gap="xs">
      {[0, 1].map((column) => (
        <List key={column} label={column === 0 ? t('Tools') : t('More tools')}>
          {tools
            .filter((_, i) => i % 2 === column)
            .map((tool) => (
              <ListItem key={tool.id} icon={tool.icon} title={t(tool.title)} onPress={() => void act(tool.id)} />
            ))}
        </List>
      ))}
    </Grid>
  )
}

function ToolsTab() {
  const t = useText()
  const audit = read(localizations)
  const logs = read(nativeLogs)
  const stream = read(logStream)
  const query = read(logSearch).trim().toLowerCase()
  const emulator = read(devices).find((d) => d.id === read(selected))
  const canReadLogs = emulator && ((emulator.platformType === 'android' && /^emulator-[0-9]+$/.test(emulator.id)) ||
    (emulator.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(emulator.id)))
  const streamLines = stream ? stream.lines.filter((line) => !query || line.toLowerCase().includes(query)).slice(-60).join('\n').slice(-6500) : ''
  const startStream = () => void guarded(async () => {
    const id = read(selected)
    if (!id) return
    return (await plugin.request('flutter.startLogStream', { workspaceId, id }, { timeoutMs: 60000 })).message
  })
  const stopStream = () => void guarded(async () =>
    (await plugin.request('flutter.stopLogStream', { workspaceId }, { timeoutMs: 30000 })).message)
  return (
    <Stack gap="xs">
      <Collapsible title={t('SDK info')}>
        <Button size="sm" variant="outline" onPress={() => void guarded(async () => {
          const request = generation
          const found = await plugin.request('flutter.sdkInfo', {}, { timeoutMs: 90000 })
          if (request === generation && found.workspaceId === workspaceId) set(sdkInfoData, found)
        })}>{t('Show SDK info')}</Button>
        {(() => { const info = read(sdkInfoData); if (!info || info.workspaceId !== workspaceId) return null
          const sdk = info.sdk
          const lines = sdk ? [
            sdk.frameworkVersion ? `Flutter ${sdk.frameworkVersion}${sdk.channel ? ` · ${sdk.channel}` : ''}` : null,
            sdk.dartSdkVersion ? `Dart ${sdk.dartSdkVersion}` : null,
            sdk.devToolsVersion ? `DevTools ${sdk.devToolsVersion}` : null
          ].filter(Boolean) : []
          return <Stack gap="none">
            {sdk ? <Text size="xs">{lines.join(' · ')}{sdk.flutterRoot ? `\n${sdk.flutterRoot}` : ''}</Text> : <Text tone="warning" size="xs">{t('flutter --version --machine did not answer with data.')}</Text>}
            <Text muted size="xs">{info.fvm.pinned
              ? (info.fvm.version ? t('FVM pins this project to {version}.', { version: info.fvm.version }) : t('FVM is active, but the pin has no readable version.'))
              : t('This SDK is not pinned by FVM.')}</Text>
            <Text muted size="xs">{t('Upgrades are not run for you: use Flutter Upgrade or FVM in your terminal.')}</Text>
          </Stack>
        })()}
      </Collapsible>
      <Collapsible title={t('Native logs')}>
        <Text muted size="xs">{t('On-demand snapshot of device errors; may include other apps. Never sent to an agent.')}</Text>
        <Row gap="xs">
          <Button size="sm" variant="outline" disabled={!canReadLogs || (stream !== null && stream.state !== 'stopped')} onPress={startStream}>{t('Stream native errors')}</Button>
          {stream && stream.state !== 'stopped' ? <Button size="sm" variant="outline" onPress={stopStream}>{t('Stop stream')}</Button> : null}
        </Row>
        {stream && stream.state !== 'stopped' ? <Text muted size="xs">{stream.source} · {t('streaming')}</Text> : null}
        {stream?.error ? <Text tone="warning" size="xs">{stream.error}</Text> : null}
        <Button disabled={!canReadLogs} onPress={() => void guarded(async () => {
          const request = generation
          const id = read(selected)
          const found = await plugin.request('flutter.deviceLogs', { workspaceId, id }, { timeoutMs: 20000 })
          if (request === generation && found.workspaceId === workspaceId && found.id === read(selected)) set(nativeLogs, found)
        })}>{t('Read native errors')}</Button>
        {logs && logs.id === read(selected) ? <Stack gap="none">
          <Text muted size="xs">{logs.source}</Text>
          <Input label={t('Filter logs')} value={read(logSearch)} onChange={(v) => set(logSearch, v)} />
          <Button size="sm" variant="outline" onPress={() => set(nativeLogs, null)}>{t('Clear logs')}</Button>
          <Text size="xs">{logs.lines.filter((line) => !query || line.toLowerCase().includes(query)).slice(-40).join('\n').slice(-6500)}</Text>
        </Stack> : null}
        {stream && (stream.state === 'running' || stream.lines.length) ? <Stack gap="none">
          <Text muted size="xs">{stream.source}{stream.dropped ? ` · ${t('{count} older lines dropped', { count: stream.dropped })}` : ''}</Text>
          {!read(nativeLogs) ? <Input label={t('Filter logs')} value={read(logSearch)} onChange={(v) => set(logSearch, v)} /> : null}
          <Text size="xs">{streamLines}</Text>
        </Stack> : null}
      </Collapsible>
      <Collapsible title={t('Localizations')}>
        <Button onPress={() => void guarded(async () => {
          const request = generation
          const found = await plugin.request('flutter.localizations', {}, { timeoutMs: 30000 })
          if (request === generation && found.workspaceId === workspaceId && found.packageName === read(activePackage)) set(localizations, found)
        })}>{t('Audit ARB files')}</Button>
        {audit?.notice ? <Text muted size="xs">{audit.notice}</Text> : null}
        {audit?.template ? <Text muted size="xs">{audit.template}</Text> : null}
        {audit?.locales.map((item) => (
          <Stack key={item.file} gap="none">
            <Text size="xs">{item.locale}: {item.error ?? `${item.total - item.missing.length}/${item.total}`}</Text>
            {item.missing.length ? <Text tone="warning" size="xs">{t('Missing keys')}: {item.missing.join(', ')}</Text> : null}
          </Stack>
        ))}
      </Collapsible>
      {TOOL_GROUPS.map((group) => (
        <Collapsible key={group.title} title={t(group.title)}>
          <ToolList tools={group.tools} />
        </Collapsible>
      ))}
    </Stack>
  )
}

function ProblemsTab() {
  const t = useText()
  const list = read(problems)
  const level = read(problemLevel)
  const counts = { error: 0, warning: 0, info: 0 }
  for (const problem of list ?? []) if (problem.severity in counts) counts[problem.severity as keyof typeof counts]++
  const shown = (list ?? []).filter((problem) => level === 'all' || problem.severity === level)
  return (
    <Stack gap="sm">
      <List label={t('Problem tools')}>
        <ListItem icon="search" title={t('Analyze')} onPress={() => void analyze()} />
        <ListItem icon="wrench" title={t('Dart Fix')} onPress={() => void act('fixApply')} />
        <ListItem icon="code" title={t('Dart Format')} onPress={() => void act('format')} />
      </List>
      {list === null ? <Text muted>{t('Run Analyze to list problems.')}</Text> : (
        <Stack gap="xs">
          <Select label={t('Show')} value={level} onChange={(v) => set(problemLevel, v)} options={[
            { value: 'all', label: `${t('All')} (${list.length})` },
            { value: 'error', label: `${t('Errors')} (${counts.error})` },
            { value: 'warning', label: `${t('Warnings')} (${counts.warning})` },
            { value: 'info', label: `${t('Info')} (${counts.info})` }
          ]} />
          {shown.length === 0 ? <Text muted>{t('Nothing to show.')}</Text> : null}
          <List label={t('Problems')}>
            {shown.slice(0, 50).map((p, i) => (
              <ListItem
                key={`${p.file}:${p.line}:${i}`}
                icon={p.severity === 'error' ? 'error' : p.severity === 'warning' ? 'warning' : 'info'}
                title={p.message}
                description={`${p.display}:${p.line}`}
                onPress={() => void openProblem(p.file)}
              />
            ))}
          </List>
        </Stack>
      )}
    </Stack>
  )
}

// The plugin settings the manifest declares. Booleans default to true unless listed in `off`.
const BOOLEAN_SETTINGS = ['hotReloadOnSave', 'formatOnSave', 'agentBridge', 'agentRefresh']
const OFF_BY_DEFAULT = new Set(['formatOnSave'])
const SDK_MODES = ['auto', 'fvm', 'flutter']
const LANGUAGES = ['auto', 'en', 'ru']

function Setting({ description, children }: { description: string; children?: OrcaNode }) {
  const t = useText()
  return (
    <Stack gap="none">
      {children}
      <Text muted size="xs">{t(description)}</Text>
    </Stack>
  )
}

function SettingsTab() {
  const t = useText()
  const values = read(settings)
  if (!values) return <Text muted>{t('Loading settings…')}</Text>
  const change = (key: string, value: boolean | string) => {
    const previous = values
    set(settings, { ...values, [key]: value })
    if (key === 'panelLanguage') set(lang, resolveLanguage(env.locale, value))
    void guarded(async () => {
      try {
        await host.call('settings.set', { key, value })
      } catch (error) {
        // Orca refused the change: show the previous value again unless a newer one replaced it.
        if (read(settings)?.[key] === value) {
          set(settings, previous)
          if (key === 'panelLanguage') set(lang, resolveLanguage(env.locale, previous.panelLanguage))
        }
        throw error
      }
      return null
    })
  }
  const mode = typeof values.sdkMode === 'string' && SDK_MODES.includes(values.sdkMode) ? values.sdkMode : 'auto'
  const language = typeof values.panelLanguage === 'string' && LANGUAGES.includes(values.panelLanguage) ? values.panelLanguage : 'auto'
  return (
    <Stack gap="sm">
      <Text muted size="xs">{t('Changes apply immediately. The agent bridge and agent refresh apply the next time an app starts.')}</Text>
      {BOOLEAN_SETTINGS.map((key) => (
        <Setting key={key} description={SETTING_DESCRIPTIONS[key]}>
          <Switch label={t(SETTING_TITLES[key])} checked={OFF_BY_DEFAULT.has(key) ? values[key] === true : values[key] !== false} onChange={(v) => change(key, v)} />
        </Setting>
      ))}
      <Setting description={SETTING_DESCRIPTIONS.sdkMode}>
        <Select label={t(SETTING_TITLES.sdkMode)} value={mode} options={[
          { value: 'auto', label: t('Auto (FVM when pinned)') }, { value: 'fvm', label: t('Always FVM') }, { value: 'flutter', label: t('Never FVM') }
        ]} onChange={(v) => change('sdkMode', v)} />
      </Setting>
      <Setting description={SETTING_DESCRIPTIONS.flutterSdkPath}>
        <Input label={t(SETTING_TITLES.flutterSdkPath)} placeholder="/path/to/flutter" value={read(sdkPathDraft)} onChange={(v) => set(sdkPathDraft, v)} />
        <Button size="sm" variant="outline" disabled={read(sdkPathDraft) === (typeof values.flutterSdkPath === 'string' ? values.flutterSdkPath : '')} onPress={() => change('flutterSdkPath', read(sdkPathDraft))}>{t('Save SDK path')}</Button>
      </Setting>
      <Setting description={SETTING_DESCRIPTIONS.panelLanguage}>
        <Select label={t(SETTING_TITLES.panelLanguage)} value={language} options={[
          { value: 'auto', label: t('Auto') }, { value: 'en', label: t('English') }, { value: 'ru', label: t('Русский') }
        ]} onChange={(v) => change('panelLanguage', v)} />
      </Setting>
    </Stack>
  )
}

// Declared after the functions above that read them, as the manifest is the source of these texts.
const SETTING_TITLES: Record<string, string> = {
  hotReloadOnSave: 'Hot reload on save',
  formatOnSave: 'Format Dart on save',
  sdkMode: 'SDK command',
  flutterSdkPath: 'Flutter SDK path',
  agentBridge: 'Local agent bridge',
  agentRefresh: 'Agent refresh requests',
  panelLanguage: 'Panel language'
}

const SETTING_DESCRIPTIONS: Record<string, string> = {
  hotReloadOnSave: 'Requests a confirmed hot reload in the matching debug workspace after an explicit Dart file save. Autosave does not trigger it.',
  formatOnSave: 'Runs dart format on a Dart file before an explicit save.',
  sdkMode: 'Auto uses fvm when the project pins a version (.fvmrc), fvm always uses it, flutter never does.',
  flutterSdkPath: 'Optional SDK root with bin/flutter. Empty uses FLUTTER_ROOT, PATH, then common local installs. Ignored for FVM.',
  agentBridge: 'Allow local clients running as your user to read status and recent logs and request reload or restart. Applies on next launch.',
  agentRefresh: 'Respond to local .dart_tool/pi_flutter_refresh requests from Pi, Claude Code or Codex in managed debug sessions. Disable if VS Code handles this package. Requires the agent bridge.',
  panelLanguage: 'Auto follows the Orca interface language.'
}

export default function Panel() {
  const t = useText()
  const last = read(result)
  const roots = read(packages)
  const area = read(tab)
  const side = area === 'problems' || area === 'settings' || area === 'packages' ? area : null
  const changeTab = (v: string) => { set(tab, v); if (v === 'build') { void loadSigning(read(buildKind)); void loadBuildOptions() } }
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
      <Header />
      {side ? (
        <Row justify="between" align="center">
          <Heading level={3}>{side === 'problems' ? t('Problems') : side === 'packages' ? t('Packages') : t('Settings')}</Heading>
          <Row gap="none">
            {side === 'packages' ? <IconButton size="sm" icon="refresh" label={t('Refresh')} tooltip={t('Refresh packages')} disabled={read(pubLoading)} onPress={() => void loadPackages()} /> : null}
            <IconButton size="sm" icon="close" label={t('Back to the tabs')} tooltip={t('Back to the tabs')} onPress={() => set(tab, 'run')} />
          </Row>
        </Row>
      ) : null}
      {side === 'problems' ? <ProblemsTab /> : side === 'settings' ? <SettingsTab /> : side === 'packages' ? <PackagesView /> : (
        /* Two short rows instead of one long strip: five tabs in Russian did not fit the narrow sidebar. */
        <Stack gap="none">
        <Tabs label={t('Flutter areas')} value={['run', 'build', 'tests'].includes(area) ? area : ''} onChange={changeTab}>
          <Tab value="run" label={t('Run')}><RunTab /></Tab>
          <Tab value="build" label={t('Build')}><BuildTab /></Tab>
          <Tab value="tests" label={t('Tests')}><TestsTab /></Tab>
        </Tabs>
        <Tabs label={t('More areas')} value={['devtools', 'tools'].includes(area) ? area : ''} onChange={changeTab}>
          <Tab value="devtools" label="DevTools"><DevToolsTab /></Tab>
          <Tab value="tools" label={t('Tools')}><ToolsTab /></Tab>
        </Tabs>
        </Stack>
      )}
    </Stack>
  )
}
