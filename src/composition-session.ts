import { exec, execFile, spawn, ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaAPI } from './orca-ambient.ts'
import { validDeviceId } from './domain/devices/devices.ts'
import { enablablePlatforms, PLATFORMS } from './domain/devices/platforms.ts'
import { isInside } from './domain/projects/analysis.ts'
import { DEVTOOLS_PAGES } from './domain/devtools/pages.ts'
import { packageRoots, parseExtensionName, projectInfo, findProjectFolders, isFlutterProject } from './adapters/node/project-files.ts'
import { killStale, killTree, pageUrl, startTooling } from './adapters/devtools/dtd.ts'
import { callExtension, cancelInspect, toggle as toggleVm, vmWsUrl, type VmClient } from './adapters/devtools/vm.ts'
import { openOrcaTab, TabUnavailable } from './adapters/orca/tabs.ts'
export { openOrcaTab, TabUnavailable } from './adapters/orca/tabs.ts'
import { launchPlan } from './adapters/flutter/launch-plan.ts'
import { createConfigurationService } from './application/configuration/service.ts'
import { createLaunchFiles } from './adapters/node/launch-files.ts'
import { dartCommand, flutterCommand, sdkInvocation, SDK_MODES, fvmPin } from './adapters/flutter/sdk.ts'
import { configuredDevice, type LaunchConfig } from './domain/configuration/launch.ts'
import { shellQuote } from './domain/configuration/document.ts'
import type { LaunchConfiguration } from './contracts/configuration.ts'
import { FlutterMachine, type MachinePlan } from './adapters/flutter/machine.ts'
import { releaseChecks as signingChecks } from './adapters/node/signing.ts'
import { createTestingService, type TestingService } from './application/testing/service.ts'
import { findTestFiles } from './adapters/node/test-files.ts'
import { TestRun } from './adapters/flutter/test-run.ts'
import { createPackagesService } from './application/quality/packages.ts'
import { createLocalizationsService } from './application/quality/localizations.ts'
import { createReleaseChecksService } from './application/quality/release-checks.ts'
import { flutterPubCommand } from './adapters/flutter/pub.ts'
import type { PubPlan } from './domain/quality/pub.ts'
import { refreshMode } from './adapters/agent/refresh.ts'
import { auditArb } from './adapters/node/localizations.ts'
import { createDeviceToolsAdapter } from './adapters/flutter/device-tools.ts'
import { createLogStreamAdapter } from './adapters/flutter/log-stream.ts'
import { createDeviceToolsService } from './application/devices/tools.ts'
import { createLogsService, type LogsService } from './application/logs/service.ts'
import { createManagedPidStore } from './adapters/storage/managed-pids.ts'
import { fetchWidgetTree, type WidgetTreeNode } from './adapters/devtools/widgets.ts'
import { avdCreatePlan, installedImages } from './adapters/flutter/avd.ts'
import { createFlutterDevicesAdapter } from './adapters/flutter/devices.ts'
import { createDevicesService } from './application/devices/service.ts'
import { createSdkService } from './application/sdk/service.ts'
import { discoverProjects } from './adapters/node/project-discovery.ts'
import { createOrcaWorkspaceHost } from './adapters/orca/workspace.ts'
import { createPreferencesStore } from './adapters/storage/preferences.ts'
import { createWorkspaceManager } from './application/session/workspace.ts'
import { createBuildService, type BuildService } from './application/build/service.ts'
import { createBuildHistoryStore } from './adapters/storage/build-history.ts'
import { createBuildArtifactsAdapter } from './adapters/node/build-artifacts.ts'
import { buildPlan } from './adapters/flutter/build-plan.ts'
import { LocalBuild } from './adapters/flutter/local-build.ts'
import { createActivityCoordinator, type ActivityCoordinator } from './application/session/activity.ts'
import { createProjectsService } from './application/projects/service.ts'
import { createProjectAnalysis } from './application/projects/analysis.ts'
import { openTerminal as openOrcaTerminal } from './adapters/orca/terminal.ts'
import { openEditorFile } from './adapters/orca/editor.ts'
import { analyzeDart } from './adapters/flutter/analyze.ts'
import { openXcode, openAndroidStudio } from './adapters/node/external-ide.ts'
import { createRunService, type RunServicePorts } from './application/run/service.ts'
import type { RunService, ManagedRun } from './application/run/ports.ts'
import { projectSessionSnapshot, type SnapshotRun } from './application/session/snapshot.ts'
import { createDevToolsService, type DevToolsService } from './application/devtools/service.ts'
import { startPreview } from './adapters/devtools/preview.ts'
import type { WorkspaceManager } from './application/session/ports.ts'
import type { AvailableDevice, SelectedDevice } from './contracts/devices.ts'
import type { SessionSnapshot } from './contracts/session.ts'
export type { SessionSnapshot } from './contracts/session.ts'

const execAsync = promisify(exec)
const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number; encoding?: 'utf8'; cwd?: string }
) => Promise<{ stdout: string; stderr: string }>


// Tab titles like the Dart-Code views: "Flutter DevTools: Inspector", extensions by name.
const pageTitle = (page: string): string => {
  const known = DEVTOOLS_PAGES.find((p) => p.id === page)
  return `Flutter DevTools: ${known ? known.title.replace(/^Flutter /, '') : page.replace(/_ext$/, '')}`
}

// Pages DevTools can show without a running app (Dart-Code isStaticTool).
const STATIC_PAGES = ['deep-links']

type Device = AvailableDevice

type HostWorkspace = { id: string; hostId: string | null; path: string }

type WorkspaceContext = {
  id: string
  path: string | null
  mode: string
  sdkPath: string
  flutter: string
  dart: string
}

type FocusedWorkspace = WorkspaceContext & { workspaceRoot: string | null; path: string | null }

type PreferencesValue = {
  packageName: string | null
  device: { id: string; name: string } | null
  configuration: string | null
}

export type DeviceCommands = {
  listDevices?: (ws: unknown) => unknown
  sdkRoot?: () => string | null
  execFile?: typeof execFileAsync
  spawn?: typeof spawn
  killStream?: (pid: number | undefined) => void
}

// The panel can override the mode configured in launch.json.
const RUN_KINDS: Record<string, { title: string; args: string; mode: string }> = {
  runDebug: { title: 'Flutter: Run', args: 'run --debug', mode: 'debug' },
  run: { title: 'Flutter: Run', args: 'run', mode: 'debug' },
  runProfile: { title: 'Flutter: Run (Profile)', args: 'run --profile', mode: 'profile' },
  runRelease: { title: 'Flutter: Run (Release)', args: 'run --release', mode: 'release' },
  attach: { title: 'Flutter: Attach', args: 'attach', mode: 'debug' }
}

// The sdkMode setting: `auto` follows the project's FVM pin, `fvm` and `flutter` force one.
export async function sdkMode(orca: OrcaAPI): Promise<string> {
  const mode = await orca.settings.get('sdkMode')
  return SDK_MODES.includes(String(mode)) ? String(mode) : 'auto'
}

async function workspaceContext(orca: OrcaAPI): Promise<WorkspaceContext> {
  const ctx = await orca.host.call('workspace.readContext', {})
  if (!ctx?.workspaceId) throw new Error('Focus a workspace first')
  const { workspaces = [] } = await orca.host.call('workspace.list', {})
  const ws = workspaces.find((w: HostWorkspace) => w.id === ctx.workspaceId)
  // shortcut: FVM is detected only on this machine; SSH and runtime workspaces use plain `flutter`. Revisit with remote support.
  const path = !ws?.hostId || ws.hostId === 'local' ? (ws?.path ?? null) : null
  const mode = await sdkMode(orca)
  const sdkPath = String(await orca.settings.get('flutterSdkPath') ?? '')
  return { id: ctx.workspaceId, path, mode, sdkPath, flutter: flutterCommand(path, mode, sdkPath), dart: dartCommand(path, mode, sdkPath) }
}

// With enter: false the command is typed but not run, so the user can finish it (e.g. the project name).
async function openTerminal(orca: OrcaAPI, workspaceId: string, title: string, text: string, { enter = true }: { enter?: boolean } = {}): Promise<string> {
  return openOrcaTerminal(orca, { workspaceId, title, command: text, enter })
}

// The command is built only from constants (`flutter`, `fvm flutter`, `dart`, `fvm dart` and fixed arguments),
// so running it through the shell is safe. Used for quick commands whose output the worker reads.
function runHere(command: string, ws: { path: string | null; flutter: string; dart: string }, { timeout = 60_000 }: { timeout?: number } = {}) {
  if (!ws.path) throw new Error('This needs a local workspace')
  return execAsync(command, { cwd: ws.path, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
}

// Inactive workspaces keep their own Flutter process. Only the focused one updates the panel.
export function createSession(orca: OrcaAPI, onChange: () => void, spawnFlutter = spawn, onLaunch: ((run: ManagedRun) => void | Promise<void>) | null = null, deviceCommands: DeviceCommands = {}, widgetConnect: unknown = null, activities: ActivityCoordinator = createActivityCoordinator()) {
  let device: SelectedDevice | null = null
  let logsService: LogsService
  let deviceToolsService: ReturnType<typeof createDeviceToolsService>
  let workspaceId: string | null = null
  const preferences = { get: (id: string) => workspaceManager.preference(id) }
  const workspaceManager: WorkspaceManager = createWorkspaceManager({
    host: createOrcaWorkspaceHost(orca),
    preferences: createPreferencesStore(orca),
    discover: discoverProjects,
    onChange: () => { syncWorkspaceState(); onChange() }
  })
  let discovery: Promise<{ found: string[]; names: Record<string, string> }> | null = null
  let projects: string[] = []
  let projectNames: Record<string, string> = {}
  const packageName = () => projects.includes(preferences.get(workspaceId ?? '')?.packageName ?? '') ? preferences.get(workspaceId ?? '')!.packageName : projects[0]

  async function focusedWorkspace(): Promise<FocusedWorkspace> {
    return await workspaceManager.focusedWorkspace()
  }

  async function context(rescan = false) {
    await workspaceManager.context(rescan)
    syncWorkspaceState()
    return snapshot()
  }

  async function selectPackage(name: string, id: string) {
    await workspaceManager.selectPackage(name, id, () => Boolean(activeRun() || buildService?.snapshot(id)))
    syncWorkspaceState()
    return snapshot()
  }

  function syncWorkspaceState() {
    workspaceId = workspaceManager.id
    projects = workspaceManager.projects
    projectNames = workspaceManager.projectNames
    const saved = workspaceManager.preference(workspaceId)
    device = saved?.device ?? null
    configuration = saved?.configuration ?? null
  }
  let runService: RunService
  const activeRun = (id?: string | null) => runService?.active(id ?? workspaceId ?? '') ?? null
  let buildService: BuildService
  let testingService: TestingService

  function snapshot(): SessionSnapshot {
    const output = runService?.output(workspaceId ?? '')
    const run: SnapshotRun | null = output ? {
      state: output.state,
      progress: output.progress,
      error: output.error,
      title: output.title,
      device: output.device,
      mode: output.mode,
      supportsRestart: output.supportsRestart !== false,
      done: output.done,
      logs: [...output.logs]
    } : null
    const workspace = workspaceManager.snapshotState()
    return projectSessionSnapshot({
      ...workspace,
      packageName: workspace.packageName ?? null,
      build: buildService?.snapshot(workspaceId) ?? null,
      run,
      canRerun: Boolean(runService?.lastKind(workspaceId ?? '')),
      tests: testingService?.snapshot(workspaceId) ?? null,
      logStream: logsService?.snapshot(workspaceId) ?? null
    })
  }
  let tooling: Promise<unknown> | null = null // legacy infrastructure handle, accessed through the DevTools application service
  let devtoolsService: DevToolsService
  let preview: { child: ChildProcess; url: string; root: string } | null = null // { child, url } of `flutter widget-preview start`
  let configuration: string | null = null // name of the .vscode/launch.json entry Run appends args from
  let announced = '' // the debug session last sent to DTD, to send only changes
  let registeredVm: string | null = null

  // Orca can stop the worker without a chance to clean up, so the pids of what we started are kept and killed next time.
  const managedPids = createManagedPidStore(orca.storage)

  async function init() {
    await managedPids.clearStale(killStale)
    // Do not assign legacy global picks (including preLaunchTask) to an arbitrary project.
    await workspaceManager.init()
    syncWorkspaceState()
    await context(true)
    void devtoolsService?.syncTooling()
  }

  function focus(id: string | null, force = false) {
    workspaceManager.focus(id, force)
    syncWorkspaceState()
    void devtoolsService?.syncTooling()
  }

  async function remember(id: string, patch: Partial<PreferencesValue>) {
    await workspaceManager.remember(id, patch)
    syncWorkspaceState()
    if (workspaceId === id) void devtoolsService?.syncTooling()
  }

  async function runCommand({ tool, title, args, enter }: { tool: string; title: string; args: string; enter?: boolean }) {
    const ws = await focusedWorkspace()
    const cd = ws.path && ws.path !== ws.workspaceRoot ? `cd ${shellQuote(ws.path)} && ` : ''
    const text = `${cd}${ws[tool as keyof typeof ws]} ${args}`
    await openTerminal(orca, ws.id, title, text, { enter: enter !== false })
    return text
  }

  const projectsPorts = {
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter, dart: ws.dart }
    },
    run: (command: string, ws: { path: string | null }, options?: { timeout?: number }) => runHere(command, ws as { path: string | null; flutter: string; dart: string }, options),
    terminal: (request: { workspaceId: string; title: string; command: string; enter?: boolean }) => openOrcaTerminal(orca, request),
    openFile: (id: string, absolute: string, shown: string) => openEditorFile(orca, id, absolute, shown),
    project: (root: string, requested: string[]) => projectInfo(root, requested),
    exists: (path: string) => existsSync(path),
    folders: findProjectFolders,
    isFlutterProject,
    openXcode,
    openAndroidStudio,
    platform: process.platform
  }
  const projectsService = createProjectsService(projectsPorts)
  const projectAnalysis = createProjectAnalysis({ workspace: projectsPorts.workspace, run: projectsPorts.run, analyze: analyzeDart })

  const devicesAdapter = createFlutterDevicesAdapter(
    (command, ws) => runHere(command, ws),
    deviceCommands.listDevices
  )
  const devicesService = createDevicesService({
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, flutter: ws.flutter, dart: ws.dart }
    },
    list: (ws) => devicesAdapter.list(ws),
    emulators: (ws) => devicesAdapter.emulators(ws),
    remember: async (id, value) => remember(id, { device: value }),
    selected: (id) => preferences.get(id)?.device,
    launch: (ws, id) => runCommand({ tool: 'flutter', title: 'Flutter: Launch Emulator', args: `emulators --launch ${id}` })
  })
  const devices = async (workspace?: { id: string; path: string | null; flutter: string; dart: string }): Promise<Device[]> =>
    devicesService.devices() as Promise<Device[]>

  const configurationService = createConfigurationService({
    workspace: { current: async () => { const ws = await focusedWorkspace(); return { id: ws.id, path: ws.path } } },
    files: createLaunchFiles(),
    preferences: { selected: (id) => preferences.get(id)?.configuration ?? null, remember: async (id, value) => { await remember(id, { configuration: value }) } }
  })
  const launchList = (ws: { path: string | null }): LaunchConfiguration[] => configurationService.listFor(ws)

  testingService = createTestingService({
    workspace: {
      current: async () => { const ws = await focusedWorkspace(); return { id: ws.id, path: ws.path, mode: ws.mode, sdkPath: ws.sdkPath } },
      packageName: () => packageName() ?? null
    },
    files: { find: findTestFiles },
    execute: { start: (plan, input) => new TestRun(plan, { ...input, start: spawnFlutter }) },
    sdk: (ws) => sdkInvocation('flutter', ws.path, ws.mode, ws.sdkPath),
    onChange
  })

  buildService = createBuildService({
    workspace: {
      current: async () => {
        const ws = await focusedWorkspace()
        return { id: ws.id, path: ws.path, mode: ws.mode, sdkPath: ws.sdkPath }
      },
      packageName: () => packageName() ?? null,
      configuration: (id) => preferences.get(id)?.configuration ?? null,
      launchConfiguration: (ws, name) => {
        const config = name ? launchList(ws).find((item) => item.name === name) : null
        return config ?? (name === null ? { args: [] } : null)
      },
      isCurrent: async (id) => (await orca.host.call('workspace.readContext', {}))?.workspaceId === id && workspaceId === id
    },
    prepare: {
      prepare: ({ workspace, configuration, target, mode }) => buildPlan(workspace, {
        ...configuration,
        request: configuration.request ?? undefined,
        flutterMode: configuration.flutterMode ?? undefined,
        program: configuration.program ?? undefined,
        deviceId: configuration.deviceId ?? undefined,
        cwd: configuration.cwd ?? undefined,
        preCommand: configuration.preCommand ?? undefined,
        env: configuration.env ?? undefined
      }, target, mode, process.platform, existsSync)
    },
    execute: {
      start: (plan, notify) => new LocalBuild(plan, notify, spawnFlutter)
    },
    history: createBuildHistoryStore(orca.storage),
    directory: createBuildArtifactsAdapter({ platform: process.platform, exec: (file, args, options) => (deviceCommands.execFile ?? execFileAsync)(file, args, options) }),
    activities,
    platform: process.platform,
    onChange
  })

  const configurations = () => configurationService.configurations()
  const writeLaunchConfiguration = (input: Parameters<typeof configurationService.writeLaunchConfiguration>[0]) => configurationService.writeLaunchConfiguration(input)
  const selectConfiguration = (name: string, expectedId?: string) => configurationService.selectConfiguration(name, expectedId)

  const selectDevice = (id: string, expectedId?: string) => devicesService.selectDevice(id, expectedId)
  const nextDevice = () => devicesService.nextDevice()
  const emulators = () => devicesService.emulators()
  const sdkService = createSdkService({
    workspace: async () => { const ws = await focusedWorkspace(); return { id: ws.id, path: ws.path, flutter: ws.flutter } },
    runVersion: async (ws) => (await runHere(`${ws.flutter} --version --machine`, { ...ws, dart: ws.flutter }, { timeout: 90_000 })).stdout,
    fvmPin
  })

  function sdkRoot(): string | null {
    if (deviceCommands.sdkRoot) return deviceCommands.sdkRoot()
    const candidates = [process.env.ANDROID_SDK_ROOT, process.env.ANDROID_HOME,
      process.platform === 'darwin' ? join(process.env.HOME ?? '', 'Library/Android/sdk') : join(process.env.HOME ?? '', 'Android/Sdk')]
    return candidates.find((candidate) => candidate && existsSync(join(candidate, 'system-images'))) ?? null
  }

  async function androidImages() {
    const ws = await focusedWorkspace()
    const sdk = sdkRoot()
    return { workspaceId: ws.id, images: sdk ? installedImages(sdk) : [] }
  }

  async function prepareAvd(opts: { workspaceId?: string; image?: string; name?: string } = {}) {
    const { workspaceId: expectedId, image, name } = opts
    const ws = await focusedWorkspace()
    if (!ws.path || ws.id !== expectedId) throw new Error('Workspace changed. Try again.')
    const sdk = sdkRoot()
    if (!sdk) throw new Error('Android SDK system images are not installed locally.')
    const plan = avdCreatePlan(name ?? '', image ?? '', installedImages(sdk), sdk, process.env.HOME ?? '')
    if ((await orca.host.call('workspace.readContext', {}))?.workspaceId !== ws.id || workspaceId !== ws.id) throw new Error('Workspace changed. Try again.')
    await openTerminal(orca, ws.id, 'Flutter: Create Android Emulator', `${shellQuote(plan.file)} ${plan.args.map((value) => shellQuote(value)).join(' ')}`, { enter: false })
    return 'Review the AVD command in the terminal and press Enter to create it. No SDK packages will be installed.'
  }

  const launchEmulator = (id: string) => devicesService.launchEmulator(id)

  async function verifiedEmulator(ws: { id: string; path: string | null; flutter: string; dart: string }, id: string | undefined) {
    if (!ws.path || preferences.get(ws.id)?.device?.id !== id) throw new Error('Select an emulator in the current workspace first.')
    const live = (await devices(ws)).find((candidate: Device) => candidate.id === id)
    if (!live) throw new Error('The selected emulator is no longer connected.')
    let isEmulator = false
    if (live.platformType === 'android' && /^emulator-[0-9]+$/.test(id as string)) {
      const { stdout } = await (deviceCommands.execFile ?? execFileAsync)('adb', ['-s', id as string, 'shell', 'getprop', 'ro.kernel.qemu'], { timeout: 5000, windowsHide: true })
      isEmulator = stdout.trim() === '1'
    } else if (live.platformType === 'ios' && process.platform === 'darwin') {
      const { stdout } = await (deviceCommands.execFile ?? execFileAsync)('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'], { timeout: 5000, windowsHide: true })
      const list = JSON.parse(stdout).devices as Record<string, { udid: string; state: string }[]> | undefined
      isEmulator = Object.values(list ?? {}).some((devices) => Array.isArray(devices) && devices.some((device) => device.udid === id && device.state === 'Booted'))
    }
    if ((await orca.host.call('workspace.readContext', {}))?.workspaceId !== ws.id || workspaceId !== ws.id || preferences.get(ws.id)?.device?.id !== id) {
      throw new Error('Workspace or selected emulator changed. Try again.')
    }
    return { ...live, isEmulator }
  }

  const deviceExecutor = createDeviceToolsAdapter(deviceCommands.execFile ?? execFileAsync)
  const streamAdapter = createLogStreamAdapter({ spawn: deviceCommands.spawn ?? spawn, kill: deviceCommands.killStream ?? killTree })
  const verifyDevice = async (id: string, selected: string | undefined) => verifiedEmulator(await focusedWorkspace(), selected)
  const currentWorkspace = async () => ({ id: (await focusedWorkspace()).id })
  deviceToolsService = createDeviceToolsService({ currentWorkspace, verifyDevice: async (id, selected) => verifyDevice(id, selected), execute: deviceExecutor.execute })
  logsService = createLogsService({
    currentWorkspace,
    verifyDevice: async (id, selected) => verifyDevice(id, selected),
    execute: deviceExecutor.execute,
    createStream: (plan, _workspaceId, notify) => streamAdapter.create(plan, notify),
    addPid: (pid) => managedPids.add(pid),
    onChange
  })

  const setGps = (opts: { workspaceId?: string; id?: string; preset?: string } = {}) => deviceToolsService.setGps(opts)
  const deviceLogs = (opts: { workspaceId?: string; id?: string } = {}) => logsService.deviceLogs(opts)
  const startLogStream = (opts: { workspaceId?: string; id?: string } = {}) => logsService.start(opts)
  const stopLogStream = (id: string | undefined) => logsService.stop(id ?? workspaceId ?? undefined)

  // Read-only SDK facts for the Tools tab; upgrade and doctor stay terminal commands.
  const sdkInfo = () => sdkService.info()

  const qualityPorts = {
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, flutter: ws.flutter }
    },
    packageName,
    runFlutter: async (ws: { path: string | null; flutter: string }, args: string[]) => (await runHere(`${ws.flutter} ${args.join(' ')}`, { ...ws, dart: ws.flutter }, { timeout: 110_000 })).stdout,
    terminal: (plan: PubPlan) => runCommand(flutterPubCommand(plan)),
    localizations: auditArb,
    releaseChecks: signingChecks
  }
  const packagesService = createPackagesService(qualityPorts)
  const localizationsService = createLocalizationsService(qualityPorts)
  const releaseChecksService = createReleaseChecksService(qualityPorts)

  // Read-only signing checks for a store release target; a warning, not a certificate.
  const releaseChecks = (target: string, expectedId?: string) => releaseChecksService.check(target, expectedId)

  const tests = () => testingService.tests()
  const startTests = (input: { workspaceId?: string; packageName?: string; scope: unknown; coverage?: boolean; device?: string | null }) => testingService.start(input)
  const cancelTests = (id: string | undefined) => {
    if (id !== workspaceId) throw new Error('No tests are running in this workspace.')
    return testingService.cancel(id)
  }

  // Dependencies as pub sees them; commands that change them run in a terminal the person watches.
  const pubOutdated = () => packagesService.outdated()
  const pub = (action: string, input: unknown) => packagesService.command(action, input as { names?: unknown; name?: unknown; dev?: unknown })
  const localizations = () => localizationsService.audit()

  const buildOptions = () => buildService.options()
  const startBuild = (input: { workspaceId: string; packageName: string; target: string; mode: string; configuration: string | null }) => buildService.start(input)
  const cancelBuild = (id: string | undefined) => buildService.cancel(id)
  const openBuildDirectory = (opts: { workspaceId?: string; packageName?: string; target?: string; mode?: string } = {}) => buildService.openDirectory(opts)

  const runPorts: RunServicePorts = {
    workspace: {
      id: () => workspaceId,
      current: async () => { const ws = await focusedWorkspace(); if (!ws.path) throw new Error('Focus a Flutter workspace first.'); return { ...ws, path: ws.path } },
      packageName,
      preference: (id) => preferences.get(id),
      remember: async (id, patch) => remember(id, patch),
      isCurrent: async (id) => (await orca.host.call('workspace.readContext', {}))?.workspaceId === id && workspaceId === id
    },
    configurations: (ws) => launchList(ws),
    prepare: (ws, config, kind, deviceValue, mode, sdkPath) => launchPlan(config as Parameters<typeof launchPlan>[0], ws, kind, deviceValue, mode, sdkPath),
    platformExists: (path) => existsSync(path),
    isInside,
    refreshMode,
    createRun: (plan, notify) => new FlutterMachine(plan as MachinePlan, notify, spawnFlutter),
    activities,
    onLaunch: onLaunch ?? undefined,
    onChange
  }
  runService = createRunService(runPorts)

  const startRun = (kindId = 'run') => runService.startRun(kindId)
  const control = (action: string, id = workspaceId) => runService.control(action, id)
  const reloadForSave = (input: { workspaceId: string | null; path: string }) => runService.reloadForSave(input)

  const analyze = () => projectAnalysis.analyze()
  const openFile = (file: string) => projectsService.openFile(file)
  const project = (platformTypes: string[] = []) => projectsService.project(platformTypes)
  const enablePlatform = (platform: string) => projectsService.enablePlatform(platform)

  // The Editor service DevTools pages (editor sidebar, property editor) call, as in Dart-Code tooling_daemon.ts.
  const debugSessions = (id = workspaceId) => {
    const run = activeRun(id)
    return run?.appId
      ? [
          {
            id: run.appId,
            name: run.title,
            vmServiceUri: run.links.vmService ? (vmWsUrl(run.links.vmService) ?? undefined) : undefined,
            flutterMode: run.mode,
            flutterDeviceId: run.deviceId,
            debuggerType: 'Flutter',
            projectRootPath: run.root
          }
        ]
      : []
  }

  async function editorDevices(ws: { id: string; path: string }) {
    const present = new Set(readdirSync(ws.path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name))
    const hasProject = existsSync(join(ws.path, 'pubspec.yaml'))
    return (await devices()).map((d: Device) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      platformType: d.platformType ?? undefined,
      category: { android: 'mobile', ios: 'mobile', web: 'web' }[d.platformType ?? ''] ?? 'desktop',
      emulator: /^emulator-|simulator/i.test(d.id) || /gphone|sdk |simulator/i.test(d.name),
      ephemeral: false,
      supported: !hasProject || !d.platformType || present.has(d.platformType as string)
    }))
  }

  async function registerEditor(t: { client: { registerService: (service: string, method: string, handler: unknown, options?: unknown) => void; setWorkspaceRoots: (roots: string[]) => void } }, ws: { id: string; path: string }) {
    const { client } = t
    const ok = { type: 'Success' }
    await Promise.all([
      client.registerService('Editor', 'getDevices', async () => ({
        type: 'GetDevicesResult',
        devices: await editorDevices(ws),
        selectedDeviceId: device?.id
      })),
      client.registerService('Editor', 'getDebugSessions', () => ({ type: 'GetDebugSessionsResult', debugSessions: debugSessions(ws.id) })),
      client.registerService('Editor', 'getActiveLocation', () => ({ type: 'ActiveLocation', selections: [] })),
      client.registerService('Editor', 'selectDevice', async ({ deviceId }: { deviceId: string }) => {
        if (typeof deviceId === 'string') await selectDevice(deviceId, ws.id)
        return ok
      }),
      client.registerService('Editor', 'enablePlatformType', async ({ platformType }: { platformType: string }) => {
        await enablePlatform(platformType)
        return ok
      }),
      client.registerService('Editor', 'hotReload', async () => (await control('reload', ws.id), ok)),
      client.registerService('Editor', 'hotRestart', async () => (await control('restart', ws.id), ok)),
      client.registerService('Editor', 'navigateToCode', async ({ uri }: { uri: string }) => {
        if (typeof uri !== 'string' || !uri.startsWith('file:')) throw new Error('Unsupported URI scheme')
        await openFile(fileURLToPath(uri))
        return ok
      }),
      client.registerService(
        'Editor',
        'openDevToolsPage',
        async (params: unknown) => (await devtoolsService.openDevToolsPage(params as { page?: string; debugSessionId?: string; requiresDebugSession?: boolean }), ok),
        { supportsForceExternal: true }
      )
    ])
    await client.setWorkspaceRoots([pathToFileURL(ws.path).toString()])
  }

  // DTD and the DevTools server are tied to a workspace (its roots decide which extensions DevTools finds),
  // so a different focused workspace gets its own.
  async function ensureTooling() {
    const ws = await focusedWorkspace()
    if (!ws.path) throw new Error('DevTools needs a local workspace')
    if (tooling) {
      const current = await tooling.catch(() => null) as { workspaceId: string; root: string; client: { open: boolean }; stop: () => void } | null
      if (current?.workspaceId === ws.id && current.root === ws.path && current.client.open) return current
      current?.stop()
      tooling = null
      announced = ''
      registeredVm = null
    }
    tooling = (async () => {
      const root = ws.path as string
      const t = await startTooling({ dart: ws.dart, cwd: root })
      await managedPids.replace((t as { pids: number[] }).pids)
      try {
        await registerEditor(t as { client: { registerService: (service: string, method: string, handler: unknown, options?: unknown) => void; setWorkspaceRoots: (roots: string[]) => void } }, { ...ws, path: root })
      } catch (error) {
        (t as { stop: () => void }).stop()
        throw error
      }
      return { ...t, root: ws.path, workspaceRoot: ws.workspaceRoot, workspaceId: ws.id }
    })().catch((error) => {
      tooling = null
      throw error
    })
    return tooling
  }

  // Dart-Code widget_preview_server.ts: the preview is served by `flutter widget-preview start --machine --web-server`
  // wired to the same DTD and DevTools server, and shown in a view instead of Chrome.
  async function widgetPreview() {
    const ws = await focusedWorkspace()
    if (preview && preview.child.exitCode === null) {
      if (preview.root === ws.path) {
        await openOrcaTab(preview.url, { worktree: ws.workspaceRoot, title: 'Flutter Widget Preview' })
        return 'Opened the widget preview'
      }
      killTree(preview.child.pid)
      preview = null
    }
    const t = await ensureTooling() as { dtd: { uri: string }; baseUrl: string }
    const args = `widget-preview start --machine --web-server --dtd-url ${t.dtd.uri} --devtools-server-address ${t.baseUrl}`
    const child = spawn(`${ws.flutter} ${args}`, { cwd: ws.path as string, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams
    await managedPids.add(child.pid)
    const url = await new Promise<string>((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => reject(new Error('The widget preview did not start in 3 minutes')), 180_000)
      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString()
        let at: number | undefined
        while ((at = buffer.indexOf('\n')) !== undefined && at >= 0) {
          const line = buffer.slice(0, at).trim()
          buffer = buffer.slice(at + 1)
          try {
            for (const event of JSON.parse(line)) {
              if ((event as { event?: string; params?: { url?: string } }).event === 'widget_preview.started' && typeof (event as { params?: { url?: string } }).params?.url === 'string') {
                clearTimeout(timer)
                resolve((event as { params: { url: string } }).params.url)
              }
            }
          } catch {
            // build output, not an event
          }
        }
      })
      child.on('exit', (code: number | null) => {
        clearTimeout(timer)
        reject(new Error(`flutter widget-preview exited with code ${code}`))
      })
    }).catch((error) => {
      killTree(child.pid)
      throw error
    })
    preview = { child, url, root: ws.path as string }
    await openOrcaTab(url, { worktree: ws.workspaceRoot, title: 'Flutter Widget Preview' })
    return 'Opened the widget preview'
  }

  async function screenshot() {
    const run = activeRun()
    if (!run?.deviceId || !validDeviceId(run.deviceId)) throw new Error('Run Flutter on a device first.')
    const plan = run.plan as MachinePlan
    const { stdout } = await execFileAsync(plan.file, [...(plan.file === 'fvm' ? ['flutter'] : []), 'screenshot', '-d', run.deviceId], { cwd: run.root, timeout: 30000 })
    return stdout.trim() || 'Screenshot saved'
  }

  async function vm(name: string) {
    const uri = activeRun()?.links.vmService
    if (!uri) throw new Error('Nothing is running. Run the app first.')
    if (name === 'dumpWidgets' || name === 'dumpRenderTree') {
      const run = activeRun()
      if (!run) throw new Error('Nothing is running. Run the app first.')
      const result = (await callExtension(uri, name === 'dumpWidgets' ? 'ext.flutter.debugDumpApp' : 'ext.flutter.debugDumpRenderTree', {})) as { data?: unknown } | undefined
      for (const line of String(result?.data ?? '').split('\n')) run.log?.(line)
      return 'See Run output'
    }
    if (name === 'cancelInspectWidget') {
      await cancelInspect(uri)
      return 'Widget inspection off'
    }
    return `${name}: ${await toggleVm(uri, name)}`
  }

  // Read-only widget summary tree of the running app; the source jump happens in the panel via openFile.
  // Nodes outside the workspace (Flutter SDK, pub cache) keep their location but never open in the editor.
  async function widgetTree() {
    const run = activeRun()
    const uri = run?.links.vmService
    if (!uri) throw new Error('Nothing is running. Run the app first.')
    if (run.mode === 'release') throw new Error('The widget tree needs a debug or profile run.')
    const ws = await focusedWorkspace()
    const tree = await fetchWidgetTree(uri, widgetConnect ? { connect: widgetConnect as (uri: string) => Promise<VmClient> } : {})
    const mark = (node: WidgetTreeNode) => {
      if (node.file) node.inside = typeof ws.path === 'string' && isInside(ws.path, node.file)
      for (const child of node.children) mark(child)
    }
    if (tree.root) mark(tree.root)
    return { workspaceId, truncated: tree.truncated, nodes: tree.nodes, root: tree.root }
  }

  // Dart-Code dart.rerunLastDebugSession: stop the run (if any) and start the same kind again.
  const rerun = () => runService.rerun()

  async function copyUri(what: string) {
    const t = await ensureTooling() as { dtd: { uri: string } }
    const value = what === 'dtd' ? t.dtd.uri : activeRun()?.links.vmService
    if (!value) throw new Error(what === 'dtd' ? 'No DTD' : 'No VM service. Run the app first.')
    const platform = process.platform as 'darwin' | 'win32' | 'linux' | 'aix' | 'android' | 'freebsd' | 'haiku' | 'netbsd' | 'openbsd' | 'sunos' | 'cygwin'
    const tool = ({ darwin: ['pbcopy', []], win32: ['clip', []] } as Record<string, [string, string[]]>)[platform] ?? ['xclip', ['-selection', 'clipboard']]
    await new Promise<void>((resolve, reject) => {
      const child = spawn(tool[0], tool[1], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }) as unknown as ChildProcessWithoutNullStreams
      child.on('error', reject)
      child.on('exit', (code: number) => (code === 0 ? resolve() : reject(new Error(`${tool[0]} exited with ${code}`))))
      child.stdin.end(value)
    })
    return 'URI copied'
  }

  // DevTools application facade. The legacy callbacks below remain only as infrastructure bridges while
  // the remaining Run integration is migrated; lifecycle and workspace checks are owned by this service.
  devtoolsService = createDevToolsService({
    workspace: async () => { const ws = await focusedWorkspace(); return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, dart: ws.dart, flutter: ws.flutter } },
    currentDevice: () => device?.id ?? null,
    debugSessions: (id) => debugSessions(id),
    startTooling: async (ws) => {
      const current = await ensureTooling() as { client: { open: boolean; postEvent: (kind: string, data: unknown) => void; registerVmService?: (uri: string, name: string) => Promise<unknown>; unregisterVmService?: (uri: string) => Promise<unknown> }; baseUrl: string; dtd: { uri: string }; stop: () => void }
      return { workspaceId: ws.id, root: ws.path, workspaceRoot: ws.workspaceRoot, baseUrl: current.baseUrl, dtdUri: current.dtd.uri, open: current.client.open, stop: current.stop, sync: async (selected, sessions) => { current.client.postEvent('deviceSelected', { deviceId: selected }); const active = (sessions as Array<{ vmServiceUri?: string; name?: string }>)[0]; if (active?.vmServiceUri) await current.client.registerVmService?.(active.vmServiceUri, active.name ?? 'Flutter') } }
    },
    addPids: async () => {},
    openTab: openOrcaTab,
    pageUrl,
    vm: (name) => vm(name),
    widgetTree: () => widgetTree(),
    preview: async () => {
      const ws = await focusedWorkspace()
      if (!ws.path) throw new Error('Widget preview needs a local workspace')
      const tooling = await devtoolsService.ensureTooling()
      const started = await startPreview(ws.flutter, ws.path, tooling.dtdUri, tooling.baseUrl, { spawn: deviceCommands.spawn, kill: killTree })
      await managedPids.add(started.child.pid)
      return { url: started.url, root: started.root, stop: () => killTree(started.child.pid) }
    },
    screenshot: () => screenshot(),
    copyUri: async (value) => { await copyUri(value === activeRun()?.links.vmService ? 'vm' : 'dtd') }
  })

  const allProjects = (task: string) => projectsService.allProjects(task)
  const openInXcode = () => projectsService.openInXcode()
  const openInAndroidStudio = () => projectsService.openInAndroidStudio()

  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    buildService.dispose()
    testingService.dispose()
    logsService?.dispose()
    runService.dispose()
    if (preview) killTree(preview.child.pid)
    devtoolsService.dispose()
    tooling?.then((t: unknown) => (t as { stop: () => void }).stop()).catch(() => {})
  }

  return {
    init,
    focus,
    context,
    selectPackage,
    snapshot,
    runCommand,
    devices,
    launchConfigurations: configurations,
    selectConfiguration,
    selectDevice,
    nextDevice,
    emulators,
    launchEmulator,
    androidImages,
    prepareAvd,
    setGps,
    deviceLogs,
    widgetTree,
    startLogStream,
    stopLogStream,
    sdkInfo,
    startRun,
    startBuild,
    cancelBuild,
    buildOptions,
    openBuildDirectory,
    localizations,
    releaseChecks,
    tests,
    startTests,
    cancelTests,
    pubOutdated,
    pub,
    writeLaunchConfiguration,
    control,
    reloadForSave,
    analyze,
    openFile,
    project,
    enablePlatform,
    widgetPreview: devtoolsService.widgetPreview,
    openSidebar: devtoolsService.openSidebar,
    openDevToolsPage: devtoolsService.openDevToolsPage,
    vm: devtoolsService.vm,
    screenshot: devtoolsService.screenshot,
    rerun,
    copyUri: devtoolsService.copyUri,
    allProjects,
    openInXcode,
    openInAndroidStudio,
    dispose
  }
}
