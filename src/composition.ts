import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import type { OrcaAPI } from './orca-ambient.ts'
import { isInside } from './domain/projects/analysis.ts'
import { projectInfo, findProjectFolders, isFlutterProject, projectDirectories, hasPubspec, filePathFromUri, pathExists } from './adapters/node/project-files.ts'
import { killStale, killTree, pageUrl, type StartTooling } from './adapters/devtools/dtd.ts'
import { vmWsUrl, callExtension, cancelInspect, toggle as toggleVm } from './adapters/devtools/vm.ts'
import { openOrcaTab, TabUnavailable } from './adapters/orca/tabs.ts'
export { openOrcaTab, TabUnavailable } from './adapters/orca/tabs.ts'
import { launchPlan } from './adapters/flutter/launch-plan.ts'
import { createConfigurationService } from './application/configuration/service.ts'
import { createLaunchFiles } from './adapters/node/launch-files.ts'
import { sdkInvocation, fvmPin } from './adapters/flutter/sdk.ts'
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
import { createFlutterCommands, currentPlatform } from './adapters/flutter/commands.ts'
import type { PubPlan } from './domain/quality/pub.ts'
import { refreshMode } from './adapters/agent/refresh.ts'
import { auditArb } from './adapters/node/localizations.ts'
import { createDeviceToolsAdapter } from './adapters/flutter/device-tools.ts'
import { createLogStreamAdapter } from './adapters/flutter/log-stream.ts'
import { createDeviceToolsService } from './application/devices/tools.ts'
import { createLogsService, type LogsService } from './application/logs/service.ts'
import { createManagedPidStore } from './adapters/storage/managed-pids.ts'
import { fetchWidgetTree } from './adapters/devtools/widgets.ts'
import { takeScreenshot } from './adapters/devtools/screenshot.ts'
import { copyToClipboard } from './adapters/node/clipboard.ts'
import { avdCreatePlan, createAndroidSdkAdapter } from './adapters/flutter/avd.ts'
import { createEmulatorVerifier, createFlutterDevicesAdapter } from './adapters/flutter/devices.ts'
import { createDevicesService } from './application/devices/service.ts'
import { createAvdService } from './application/devices/avd.ts'
import { createDeviceVerification } from './application/devices/verification.ts'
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
import { createApplicationLifecycle } from './application/session/lifecycle.ts'
import { createProjectsService } from './application/projects/service.ts'
import { createProjectAnalysis } from './application/projects/analysis.ts'
import { openTerminal as openOrcaTerminal, openWorkspaceCommand } from './adapters/orca/terminal.ts'
import { openEditorFile } from './adapters/orca/editor.ts'
import { analyzeDart } from './adapters/flutter/analyze.ts'
import { openXcode, openAndroidStudio } from './adapters/node/external-ide.ts'
import { createRunService, type RunServicePorts } from './application/run/service.ts'
import type { RunService, ManagedRun } from './application/run/ports.ts'
import { projectApplicationSnapshot } from './application/session/snapshot.ts'
import { createDevToolsService, type DevToolsService } from './application/devtools/service.ts'
import { createEditorService } from './application/devtools/editor.ts'
import { createDebugSessions } from './application/devtools/debug-sessions.ts'
import { createToolingAdapter } from './adapters/devtools/tooling.ts'
import type { StartPreview } from './adapters/devtools/preview.ts'
import type { WorkspaceManager } from './application/session/ports.ts'
import type { AvailableDevice, SelectedDevice } from './contracts/devices.ts'
import type { SessionSnapshot } from './contracts/session.ts'
export type { SessionSnapshot } from './contracts/session.ts'

const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number; encoding?: 'utf8'; cwd?: string }
) => Promise<{ stdout: string; stderr: string }>


type Device = AvailableDevice

type FocusedWorkspace = {
  id: string
  path: string | null
  workspaceRoot: string | null
  mode: string
  sdkPath: string
  flutter: string
  dart: string
}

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

export type DevToolsOptions = {
  startTooling?: StartTooling
  startPreview?: StartPreview
  openTab?: typeof openOrcaTab
  copyUri?: (value: string) => Promise<void>
  killPreview?: (pid: number | undefined) => void
}

export type ApplicationOptions = {
  spawnFlutter?: typeof spawn
  onLaunch?: ((run: ManagedRun) => void | Promise<void>) | null
  deviceCommands?: DeviceCommands
  widgetConnect?: unknown
  activity?: ActivityCoordinator
  devtools?: DevToolsOptions
}

const commands = createFlutterCommands()

// Inactive workspaces keep their own Flutter process. Only the focused one updates the panel.
export function createApplication(
  orca: OrcaAPI,
  onChange: () => void,
  optionsOrSpawn: ApplicationOptions | typeof spawn = spawn,
  onLaunch: ((run: ManagedRun) => void | Promise<void>) | null = null,
  deviceCommands: DeviceCommands = {},
  widgetConnect: unknown = null,
  activities: ActivityCoordinator = createActivityCoordinator()
) {
  const options = typeof optionsOrSpawn === 'function'
    ? { spawnFlutter: optionsOrSpawn, onLaunch, deviceCommands, widgetConnect, activity: activities }
    : optionsOrSpawn
  const spawnFlutter = options.spawnFlutter ?? spawn
  const launchCallback = options.onLaunch ?? null
  const commandOverrides = options.deviceCommands ?? {}
  const widgetConnection = options.widgetConnect ?? null
  const activityCoordinator = options.activity ?? activities
  let logsService: LogsService
  let deviceToolsService: ReturnType<typeof createDeviceToolsService>
  const workspaceHost = createOrcaWorkspaceHost(orca)
  const workspaceManager: WorkspaceManager = createWorkspaceManager({
    host: workspaceHost,
    preferences: createPreferencesStore(orca),
    discover: discoverProjects,
    onChange,
    onContextChange: () => {
      devtoolsService?.invalidateContext()
    }
  })
  const preferences = { get: (id: string) => workspaceManager.preference(id) }
  const packageName = () => workspaceManager.packageName() ?? null

  async function focusedWorkspace(): Promise<FocusedWorkspace> {
    return await workspaceManager.focusedWorkspace()
  }

  async function context(rescan = false) {
    await workspaceManager.context(rescan)
    return snapshot()
  }

  async function selectPackage(name: string, id: string) {
    await workspaceManager.selectPackage(name, id, () => Boolean(activeRun() || buildService?.snapshot(id)))
    return snapshot()
  }
  let runService: RunService
  const activeRun = (id?: string | null) => runService?.active(id ?? workspaceManager.id ?? '') ?? null
  let buildService: BuildService
  let testingService: TestingService

  function snapshot(): SessionSnapshot {
    const workspaceId = workspaceManager.id
    return projectApplicationSnapshot({
      workspace: workspaceManager.snapshotState(),
      run: runService?.output(workspaceId ?? '') ?? null,
      build: buildService?.snapshot(workspaceId) ?? null,
      canRerun: Boolean(runService?.lastKind(workspaceId ?? '')),
      tests: testingService?.snapshot(workspaceId) ?? null,
      logStream: logsService?.snapshot(workspaceId) ?? null
    })
  }
  let devtoolsService: DevToolsService

  // Orca can stop the worker without a chance to clean up, so the pids of what we started are kept and killed next time.
  const managedPids = createManagedPidStore(orca.storage)

  const lifecycle = createApplicationLifecycle({
    recover: () => managedPids.clearStale(killStale),
    initialize: async () => {
      // Do not assign legacy global picks (including preLaunchTask) to an arbitrary project.
      await workspaceManager.init()
      await context()
      void devtoolsService?.syncTooling().catch(() => {})
    },
    dispose: [
      () => buildService?.dispose(),
      () => testingService?.dispose(),
      () => logsService?.dispose(),
      () => runService?.dispose(),
      () => devtoolsService?.dispose()
    ]
  })

  const init = () => lifecycle.init()

  function focus(id: string | null, force = false) {
    workspaceManager.focus(id, force)
  }

  async function remember(id: string, patch: Partial<PreferencesValue>) {
    await workspaceManager.remember(id, patch)
  }


  const projectsPorts = {
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter, dart: ws.dart }
    },
    run: (command: string, ws: { path: string | null; flutter: string; dart: string }, options?: { timeout?: number }) => commands.project(command, ws, options?.timeout),
    terminal: (request: { workspaceId: string; title: string; command: string; enter?: boolean }) => openOrcaTerminal(orca, request),
    openFile: (id: string, absolute: string, shown: string) => openEditorFile(orca, id, absolute, shown),
    project: (root: string, requested: string[]) => projectInfo(root, requested),
    exists: pathExists,
    folders: findProjectFolders,
    isFlutterProject,
    openXcode,
    openAndroidStudio,
    platform: currentPlatform
  }
  const projectsService = createProjectsService(projectsPorts)
  const runCommand = async ({ tool, title, args, enter }: { tool: string; title: string; args: string; enter?: boolean }) => {
    const ws = await focusedWorkspace()
    return openWorkspaceCommand(orca, { workspaceId: ws.id, workspaceRoot: ws.workspaceRoot, path: ws.path, title, tool: ws[tool as 'flutter' | 'dart'], args, enter })
  }
  const projectAnalysis = createProjectAnalysis({ workspace: projectsPorts.workspace, run: projectsPorts.run, analyze: analyzeDart })

  const devicesAdapter = createFlutterDevicesAdapter(
    (command, ws) => commands.project(command, ws),
    commandOverrides.listDevices
  )
  const devicesService = createDevicesService({
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter, dart: ws.dart }
    },
    list: (ws) => devicesAdapter.list(ws),
    emulators: (ws) => devicesAdapter.emulators(ws),
    remember: async (id, value) => remember(id, { device: value }),
    selected: (id) => preferences.get(id)?.device,
    launch: async (ws, id) => openWorkspaceCommand(orca, { workspaceId: ws.id, workspaceRoot: ws.workspaceRoot ?? ws.path, path: ws.path, title: 'Flutter: Launch Emulator', tool: ws.flutter, args: `emulators --launch ${id}` })
  })
  const devices = async (context?: { workspaceId: string; isCurrent: () => boolean }): Promise<Device[]> =>
    devicesService.devices(context) as Promise<Device[]>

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
      isCurrent: async (id) => (await workspaceHost.context())?.workspaceId === id && workspaceManager.id === id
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
      }, target, mode, currentPlatform, pathExists)
    },
    execute: {
      start: (plan, notify) => new LocalBuild(plan, notify, spawnFlutter)
    },
    history: createBuildHistoryStore(orca.storage),
    directory: createBuildArtifactsAdapter({ platform: currentPlatform, exec: (file, args, options) => (commandOverrides.execFile ?? execFileAsync)(file, args, options) }),
    activities: activityCoordinator,
    platform: currentPlatform,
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
    runVersion: async (ws) => (await commands.flutter({ ...ws, dart: ws.flutter }, ['--version', '--machine'], 90_000)).stdout,
    fvmPin
  })

  const launchEmulator = (id: string) => devicesService.launchEmulator(id)
  const sdkAdapter = createAndroidSdkAdapter({ override: commandOverrides.sdkRoot })
  const avdService = createAvdService({
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, flutter: ws.flutter, dart: ws.dart }
    },
    sdkRoot: sdkAdapter.root,
    images: sdkAdapter.images,
    createPlan: avdCreatePlan,
    terminal: (request) => openOrcaTerminal(orca, request),
    quote: shellQuote,
    home: () => process.env.HOME ?? '',
    isCurrent: async (id) => (await workspaceHost.context())?.workspaceId === id && workspaceManager.id === id
  })

  const deviceExecutor = createDeviceToolsAdapter(commandOverrides.execFile ?? execFileAsync)
  const emulatorVerifier = createEmulatorVerifier({ execFile: commandOverrides.execFile ?? execFileAsync, platform: currentPlatform })
  const deviceVerification = createDeviceVerification({
    currentWorkspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, flutter: ws.flutter, dart: ws.dart }
    },
    selected: (id) => preferences.get(id)?.device,
    list: (ws) => devicesAdapter.list(ws),
    isEmulator: emulatorVerifier
  })
  const streamAdapter = createLogStreamAdapter({
    spawn: commandOverrides.spawn ?? spawn,
    kill: commandOverrides.killStream ?? killTree,
    addPid: (pid) => managedPids.add(pid),
    removePid: (pid) => managedPids.remove(pid)
  })
  const currentWorkspace = async () => ({ id: (await focusedWorkspace()).id })
  deviceToolsService = createDeviceToolsService({ currentWorkspace, verifyDevice: deviceVerification.verify, execute: deviceExecutor.execute })
  logsService = createLogsService({
    currentWorkspace,
    verifyDevice: deviceVerification.verify,
    execute: deviceExecutor.execute,
    createStream: (plan, _workspaceId, notify) => streamAdapter.create(plan, notify),
    onChange
  })

  const setGps = (opts: { workspaceId?: string; id?: string; preset?: string } = {}) => deviceToolsService.setGps(opts)
  const deviceLogs = (opts: { workspaceId?: string; id?: string } = {}) => logsService.deviceLogs(opts)
  const startLogStream = (opts: { workspaceId?: string; id?: string } = {}) => logsService.start(opts)
  const stopLogStream = (id: string | undefined) => logsService.stop(id ?? workspaceManager.id ?? undefined)

  // Read-only SDK facts for the Tools tab; upgrade and doctor stay terminal commands.
  const sdkInfo = () => sdkService.info()

  const qualityPorts = {
    workspace: async () => {
      const ws = await focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter }
    },
    packageName,
    runFlutter: async (ws: { path: string | null; flutter: string }, args: string[]) => (await commands.flutter({ ...ws, dart: ws.flutter }, args, 110_000)).stdout,
    terminal: async (plan: PubPlan, ws: { id: string; path: string | null; workspaceRoot?: string | null; flutter: string }) => openWorkspaceCommand(orca, { workspaceId: ws.id, workspaceRoot: ws.workspaceRoot ?? ws.path, path: ws.path, title: plan.title, tool: ws.flutter, args: plan.args, enter: plan.enter }),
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
    if (id !== workspaceManager.id) throw new Error('No tests are running in this workspace.')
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
      id: () => workspaceManager.id,
      current: async () => { const ws = await focusedWorkspace(); if (!ws.path) throw new Error('Focus a Flutter workspace first.'); return { ...ws, path: ws.path } },
      packageName,
      preference: (id) => preferences.get(id),
      remember: async (id, patch) => remember(id, patch),
      isCurrent: async (id) => (await workspaceHost.context())?.workspaceId === id && workspaceManager.id === id
    },
    configurations: (ws) => launchList(ws),
    prepare: (ws, config, kind, deviceValue, mode, sdkPath) => launchPlan(config as Parameters<typeof launchPlan>[0], ws, kind, deviceValue, mode, sdkPath),
    platformExists: pathExists,
    isInside,
    refreshMode,
    createRun: (plan, notify) => new FlutterMachine(plan as MachinePlan, notify, spawnFlutter),
    activities: activityCoordinator,
    onLaunch: launchCallback ?? undefined,
    onChange: () => {
      onChange()
      void devtoolsService?.syncTooling().catch(() => {})
    }
  }
  runService = createRunService(runPorts)

  const startRun = (kindId = 'run') => runService.startRun(kindId)
  const control = (action: string, id = workspaceManager.id) => runService.control(action, id)
  const reloadForSave = (input: { workspaceId: string | null; path: string }) => runService.reloadForSave(input)

  const analyze = () => projectAnalysis.analyze()
  const openFile = (file: string) => projectsService.openFile(file)
  const project = (platformTypes: string[] = []) => projectsService.project(platformTypes)
  const enablePlatform = (platform: string) => projectsService.enablePlatform(platform)

  const debugSessions = createDebugSessions({
    currentRun: (id) => {
      const run = activeRun(id)
      return run ? {
        root: run.root,
        mode: run.mode,
        deviceId: run.deviceId,
        title: run.title,
        appId: run.appId,
        done: run.done,
        vmServiceUri: run.links.vmService,
        vmServiceUriSource: run.links.vmServiceSource
      } : null
    },
    vmServiceUri: vmWsUrl
  })

  const editorService = createEditorService({
    devices: async (id, isCurrent) => {
      const result = await devices({ workspaceId: id, isCurrent })
      return result.map((d: Device) => ({ id: d.id, name: d.name, platform: d.platform, platformType: d.platformType ?? undefined }))
    },
    selectedDevice: (id) => workspaceManager.preference(id)?.device?.id,
    debugSessions,
    selectDevice: async (id, workspaceId, isCurrent) => { await devicesService.selectDevice(id, workspaceId, isCurrent) },
    enablePlatform: async (platform, workspaceId, isCurrent) => {
      await projectsService.enablePlatform(platform, { workspaceId, isCurrent })
    },
    hotReload: async (workspaceId, isCurrent) => {
      const run = runService.active(workspaceId)
      if (!run) { await runService.control('reload', workspaceId); return }
      await runService.control('reload', workspaceId, { run, isCurrent })
    },
    hotRestart: async (workspaceId, isCurrent) => {
      const run = runService.active(workspaceId)
      if (!run) { await runService.control('restart', workspaceId); return }
      await runService.control('restart', workspaceId, { run, isCurrent })
    },
    navigateToCode: async (file, workspaceId, shown) => {
      await openEditorFile(orca, workspaceId, file, shown)
    },
    openDevToolsPage: async (params, workspaceId, isCurrent) => {
      if (!isCurrent() || workspaceManager.id !== workspaceId) throw new Error('Workspace changed')
      await devtoolsService.openDevToolsPage(params as { page?: string; debugSessionId?: string; requiresDebugSession?: boolean }, isCurrent)
    },
    files: { directories: projectDirectories, hasPubspec, fromFileUri: filePathFromUri }
  })




  // Dart-Code dart.rerunLastDebugSession: stop the run (if any) and start the same kind again.
  const rerun = () => runService.rerun()


  const toolingAdapter = createToolingAdapter({
    editor: (workspace, isCurrent) => editorService.registration(workspace, isCurrent),
    addPid: (pid) => managedPids.add(pid),
    removePid: (pid) => managedPids.remove(pid),
    startTooling: options.devtools?.startTooling,
    startPreview: options.devtools?.startPreview,
    killPreview: options.devtools?.killPreview
  })

  // DevTools application facade. The remaining Run integration is migrated separately.
  devtoolsService = createDevToolsService({
    workspace: async () => { const ws = await focusedWorkspace(); return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, dart: ws.dart, flutter: ws.flutter } },
    currentDevice: () => workspaceManager.preference()?.device?.id ?? null,
    debugSessions: (id) => debugSessions(id),
    startTooling: (ws, cancellation) => toolingAdapter.start(ws, cancellation),
    openTab: options.devtools?.openTab ?? openOrcaTab,
    pageUrl,
    currentRun: (id) => activeRun(id),
    vm: { callExtension, toggle: async (uri, name) => String(await toggleVm(uri, name)), cancelInspect },
    widgetTree: async (uri) => {
      const tree = await fetchWidgetTree(uri, widgetConnection ? { connect: widgetConnection as (uri: string) => Promise<import('./adapters/devtools/vm.ts').VmClient> } : {})
      return { workspaceId: null, truncated: tree.truncated, nodes: tree.nodes, root: tree.root }
    },
    isInside,
    preview: (input) => toolingAdapter.preview({ ...input, spawn: commandOverrides.spawn }),
    screenshot: (file, root, deviceId) => takeScreenshot(file, root, deviceId),
    copyUri: options.devtools?.copyUri ?? ((value) => copyToClipboard(value))
  })

  const allProjects = (task: string) => projectsService.allProjects(task)
  const openInXcode = () => projectsService.openInXcode()
  const openInAndroidStudio = () => projectsService.openInAndroidStudio()

  const dispose = () => lifecycle.dispose()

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
    androidImages: avdService.androidImages,
    prepareAvd: avdService.prepareAvd,
    setGps,
    deviceLogs,
    widgetTree: devtoolsService.widgetTree,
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
