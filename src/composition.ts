import { execFile, spawn } from 'node:child_process'
import { relative } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaAPI } from './orca-ambient.ts'
import { isInside } from './domain/projects/analysis.ts'
import { projectInfo, findProjectFolders, isFlutterProject, projectDirectories, hasPubspec, filePathFromUri, pathExists } from './adapters/node/project-files.ts'
import { killStale, killTree, pageUrl, type StartTooling } from './adapters/devtools/dtd.ts'
import { vmWsUrl, callExtension, cancelInspect, toggle as toggleVm } from './adapters/devtools/vm.ts'
import { WidgetPickerAdapter } from './adapters/devtools/widget-picker.ts'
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
import { createChangeTracker } from './adapters/agent/change-tracker.ts'
import { auditArb } from './adapters/node/localizations.ts'
import { createDeviceToolsAdapter } from './adapters/flutter/device-tools.ts'
import { createLogStreamAdapter } from './adapters/flutter/log-stream.ts'
import { createDeviceToolsService } from './application/devices/tools.ts'
import { createLogsService, type LogsService } from './application/logs/service.ts'
import { createManagedPidStore } from './adapters/storage/managed-pids.ts'
import { fetchWidgetTree } from './adapters/devtools/widgets.ts'
import type { VmClient } from './adapters/devtools/vm.ts'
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
import { createFeedbackAgentsAdapter } from './adapters/orca/feedback-agents.ts'
import { createWidgetFeedbackAgents } from './application/devtools/widget-feedback.ts'
import { createPreferencesStore } from './adapters/storage/preferences.ts'
import { createWorkspaceManager } from './application/session/workspace.ts'
import { createBuildService, type BuildService } from './application/build/service.ts'
import { createBuildHistoryStore } from './adapters/storage/build-history.ts'
import { createBuildArtifactsAdapter } from './adapters/node/build-artifacts.ts'
import { buildPlan } from './adapters/flutter/build-plan.ts'
import { LocalBuild } from './adapters/flutter/local-build.ts'
import { createActivityCoordinator, type ActivityCoordinator } from './application/session/activity.ts'
import { createAgentActivity } from './application/agent/activity.ts'
import { createAgentAutoRefresh } from './application/agent/auto-refresh.ts'
import { createCliInstallation } from './adapters/agent/cli-installation.ts'
import { createCliSetup } from './application/agent/cli-setup.ts'
import { createInstructionSetup } from './application/agent/instruction-setup.ts'
import { createAgentSetup } from './application/agent/setup.ts'
import { createInstructionFiles } from './adapters/agent/instruction-files.ts'
import type { AgentActivity } from './application/agent/ports.ts'
import { createApplicationLifecycle } from './application/session/lifecycle.ts'
import { createProjectsService } from './application/projects/service.ts'
import { createProjectAnalysis } from './application/projects/analysis.ts'
import { openTerminal as openOrcaTerminal, openWorkspaceCommand } from './adapters/orca/terminal.ts'
import { logEditorMarker, openEditorFile, prepareLogEditor } from './adapters/orca/editor.ts'
import type { RunLogClearInput } from './contracts/run-logs.ts'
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
import type { PreferencesValue, WorkspaceManager } from './application/session/ports.ts'
import type { AvailableDevice, SelectedDevice } from './contracts/devices.ts'
import type { SessionSnapshot } from './contracts/session.ts'
import type { WidgetPickerContextInput } from './contracts/commands.ts'
import type { WidgetPickerSnapshot } from './contracts/devtools.ts'
import type { WidgetFeedbackCopyInput, WidgetFeedbackSendInput } from './contracts/widget-feedback.ts'
import { formatWidgetFeedbackMarkdown, MAX_MARKDOWN_LENGTH } from './domain/devtools/widget-feedback.ts'
import { AGENT_FEATURE_KEYS, agentFeaturePolicy } from './domain/agent/features.ts'
import { diagnosticsSnapshot, collectDiagnostics } from './domain/run/observation.ts'
import { formatDiagnosticsMarkdown } from './domain/run/diagnostics.ts'
import { createVerification } from './application/agent/verification.ts'
import { createNetworkInspector } from './adapters/devtools/network.ts'
import { createCompare } from './adapters/orca/figma.ts'
import { randomUUID as visualId } from 'node:crypto'
export type { SessionSnapshot } from './contracts/session.ts'

const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number; encoding?: 'utf8'; cwd?: string }
) => Promise<{ stdout: string; stderr: string }>


type Device = AvailableDevice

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
  widgetConnect?: (uri: string) => Promise<VmClient>
  activity?: ActivityCoordinator
  devtools?: DevToolsOptions
  onWidgetPickerChange?: (snapshot: WidgetPickerSnapshot) => void
  onWidgetFeedbackAgentsChange?: (snapshot: import('./contracts/widget-feedback.ts').WidgetFeedbackAgentsSnapshot) => void
}

const commands = createFlutterCommands()

// Inactive workspaces keep their own Flutter process. Only the focused one updates the panel.
export function createApplication(
  orca: OrcaAPI,
  onChange: () => void,
  options: ApplicationOptions = {}
) {
  const spawnFlutter = options.spawnFlutter ?? spawn
  const launchCallback = options.onLaunch ?? null
  const commandOverrides = options.deviceCommands ?? {}
  const widgetConnection = options.widgetConnect
  const activityCoordinator = options.activity ?? createActivityCoordinator()
  const agentActivity: AgentActivity = createAgentActivity()
  const cliSetup = createCliSetup(createCliInstallation())
  const instructionSetup = createInstructionSetup(createInstructionFiles())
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
      compare?.reset()
      visual = undefined
      for (const [run, network] of networks) { verification.cancel(run); void network.stop() }
    }
  })
  const packageName = () => workspaceManager.packageName() ?? null
  const feedbackAgents = createWidgetFeedbackAgents({
    adapter: createFeedbackAgentsAdapter(orca),
    currentWorkspace: () => workspaceManager.id ?? null
  })
  const unsubscribeFeedbackAgents = options.onWidgetFeedbackAgentsChange ? feedbackAgents.subscribe(options.onWidgetFeedbackAgentsChange) : () => {}
  const agentSetup = createAgentSetup({
    cli: cliSetup,
    instructions: instructionSetup,
    workspace: () => workspaceManager.focusedWorkspace(),
    packageName: () => workspaceManager.packageName()
  })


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
      run: runService?.output(workspaceId ?? '', workspaceManager.packageName()) ?? null,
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
      () => { verification.dispose(); compare.reset(); for (const network of networks.values()) void network.dispose() },
      () => runService?.dispose(),
      () => agentAutoRefresh?.dispose(),
      () => devtoolsService?.dispose(),
      () => agentActivity.dispose(),
      () => { unsubscribeFeedbackAgents(); feedbackAgents.dispose() }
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
      const ws = await workspaceManager.focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter, dart: ws.dart }
    },
    run: (command: string, ws: { path: string | null; flutter: string; dart: string }, options?: { timeout?: number }) => commands.project(command, ws, options?.timeout),
    openFile: (id: string, absolute: string, shown: string) => openEditorFile(orca, id, absolute, shown),
    project: (root: string, requested: string[]) => projectInfo(root, requested),
    exists: pathExists,
    folders: findProjectFolders,
    isFlutterProject,
    openXcode,
    openAndroidStudio,
    platform: currentPlatform
  }
  const projectsService = createProjectsService({
    ...projectsPorts,
    terminal: (request) => openOrcaTerminal(orca, request),
    command: (request) => openWorkspaceCommand(orca, request)
  })
  const runCommand = (command: { tool: string; title: string; args: string; enter?: boolean }) => projectsService.runCommand(command)
  const projectAnalysis = createProjectAnalysis({ workspace: projectsPorts.workspace, run: projectsPorts.run, analyze: analyzeDart })

  const devicesAdapter = createFlutterDevicesAdapter(
    (command, ws) => commands.project(command, ws),
    commandOverrides.listDevices
  )
  const devicesService = createDevicesService({
    workspace: async () => {
      const ws = await workspaceManager.focusedWorkspace()
      return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, flutter: ws.flutter, dart: ws.dart }
    },
    list: (ws) => devicesAdapter.list(ws),
    emulators: (ws) => devicesAdapter.emulators(ws),
    remember: async (id, value) => remember(id, { device: value }),
    selected: (id) => workspaceManager.preference(id)?.device,
    launch: async (ws, id) => openWorkspaceCommand(orca, { workspaceId: ws.id, workspaceRoot: ws.workspaceRoot ?? ws.path, path: ws.path, title: 'Flutter: Launch Emulator', tool: ws.flutter, args: `emulators --launch ${id}` })
  })
  const devices = async (context?: { workspaceId: string; isCurrent: () => boolean }): Promise<Device[]> =>
    devicesService.devices(context) as Promise<Device[]>

  const configurationService = createConfigurationService({
    workspace: { current: async () => { const ws = await workspaceManager.focusedWorkspace(); return { id: ws.id, path: ws.path } } },
    files: createLaunchFiles(),
    preferences: { selected: (id) => workspaceManager.preference(id)?.configuration ?? null, remember: async (id, value) => { await remember(id, { configuration: value }) } }
  })
  const launchList = (ws: { path: string | null }): LaunchConfiguration[] => configurationService.listFor(ws)

  testingService = createTestingService({
    workspace: {
      current: async () => { const ws = await workspaceManager.focusedWorkspace(); return { id: ws.id, path: ws.path, mode: ws.mode, sdkPath: ws.sdkPath } },
      currentWorkspaceId: () => workspaceManager.id,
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
        const ws = await workspaceManager.focusedWorkspace()
        return { id: ws.id, path: ws.path, mode: ws.mode, sdkPath: ws.sdkPath }
      },
      packageName: () => packageName() ?? null,
      configuration: (id) => workspaceManager.preference(id)?.configuration ?? null,
      launchConfigurations: (ws) => launchList(ws),
      isCurrent: async (id) => (await workspaceHost.context())?.workspaceId === id && workspaceManager.id === id
    },
    prepare: {
      prepare: ({ workspace, configuration, target, mode }) => buildPlan(workspace, configuration, target, mode, currentPlatform, pathExists)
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

  const selectDevice = (id: string, expectedId?: string) => devicesService.selectDevice(id, expectedId)
  const sdkService = createSdkService({
    workspace: async () => { const ws = await workspaceManager.focusedWorkspace(); return { id: ws.id, path: ws.path, flutter: ws.flutter } },
    runVersion: async (ws) => (await commands.flutter({ ...ws, dart: ws.flutter }, ['--version', '--machine'], 90_000)).stdout,
    fvmPin
  })

  const sdkAdapter = createAndroidSdkAdapter({ override: commandOverrides.sdkRoot })
  const avdService = createAvdService({
    workspace: async () => {
      const ws = await workspaceManager.focusedWorkspace()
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
      const ws = await workspaceManager.focusedWorkspace()
      return { id: ws.id, path: ws.path, flutter: ws.flutter, dart: ws.dart }
    },
    selected: (id) => workspaceManager.preference(id)?.device,
    list: (ws) => devicesAdapter.list(ws),
    isEmulator: emulatorVerifier
  })
  const streamAdapter = createLogStreamAdapter({
    spawn: commandOverrides.spawn ?? spawn,
    kill: commandOverrides.killStream ?? killTree,
    addPid: (pid) => managedPids.add(pid),
    removePid: (pid) => managedPids.remove(pid)
  })
  const currentWorkspace = async () => ({ id: (await workspaceManager.focusedWorkspace()).id })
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

  const qualityPorts = {
    workspace: async () => {
      const ws = await workspaceManager.focusedWorkspace()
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

  const startTests = (input: { workspaceId?: string; packageName?: string; scope: unknown; coverage?: boolean; device?: string | null }) => testingService.start(input)

  // Dependencies as pub sees them; commands that change them run in a terminal the person watches.
  const pub = (action: string, input: unknown) => packagesService.command(action, input as { names?: unknown; name?: unknown; dev?: unknown })

  const startBuild = (input: { workspaceId: string; packageName: string; target: string; mode: string; configuration: string | null }) => buildService.start(input)

  let agentAutoRefresh: ReturnType<typeof createAgentAutoRefresh> | undefined
  // Every Agent Integration switch is re-read per request; a missing value keeps the feature on.
  let detectionEnabled = false
  const agentFeatures = async () => {
    const entries = await Promise.all(AGENT_FEATURE_KEYS.map(async key => [key, await orca.settings.get(key)] as const))
    const flags = agentFeaturePolicy(Object.fromEntries(entries))
    detectionEnabled = flags.agentErrorDetection
    return flags
  }
  const networks = new Map<ManagedRun, ReturnType<typeof createNetworkInspector>>()
  const current = (run: ManagedRun) => activeRun() === run && run.packageName === packageName() && !run.done
  const verification = createVerification({ features: agentFeatures, current, agents: feedbackAgents, changed: onChange })
  let visual: { run: ManagedRun; id: string; path: string } | undefined
  const compare = createCompare(orca, {
    marker: () => workspaceManager.id && packageName() ? logEditorMarker(workspaceManager.id, `compare:${packageName()}`) : null,
    workspace: () => workspaceManager.focusedWorkspace(),
    run: () => { const run = activeRun(); return run && current(run) ? run : null },
    allowed: async () => (await agentFeatures()).agentScreenshots,
    widget: () => {
      const widget = devtoolsService.widgetPicker.snapshot().widget
      return widget?.size && visual && widget.visualId === visual.id && current(visual.run) ? {name: widget.name, ...widget.size} : undefined
    }, send: feedbackAgents.send
  })
  const runPorts: RunServicePorts = {
    workspace: {
      id: () => workspaceManager.id,
      current: async () => { const ws = await workspaceManager.focusedWorkspace(); if (!ws.path) throw new Error('Focus a Flutter workspace first.'); return { ...ws, path: ws.path } },
      packageName,
      preference: (id) => workspaceManager.preference(id),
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
    onRefreshed: (workspaceId, runId) => {
      if (visual?.run.history.id === runId) visual = undefined
      const run = activeRun(workspaceId)
      if (run) {
        verification.cancel(run)
        void agentFeatures().then(() => { if (current(run)) onChange() }).catch(() => { detectionEnabled = false })
      }
      // A detached panel must not turn a successful Flutter refresh into a failed one.
      try { orca.panels?.post?.('flutter.sourcesRefreshed', { workspaceId, runId }) } catch { /* panel unavailable */ }
    },
    onLaunch: async (run) => {
      const network = createNetworkInspector(() => run.links.vmService, async () => current(run) && (await agentFeatures()).agentNetworkInspector, widgetConnection)
      networks.set(run, network)
      run.networkInspector = network.read
      run.verificationImage = () => verification.image(run)
      void run.closed.then(() => {
        verification.cancel(run); networks.delete(run); void network.dispose()
        if (visual?.run === run) visual = undefined
      })
      agentAutoRefresh?.attach(run)
      // The Bridge must use the same worker-side policy as the panel. Do not expose
      // the refresh state directly: settings are re-read for every request so a
      // disabled data channel cannot be reached through a stale Run object.
      run.agentIntegration = () => agentIntegration(run.workspaceId ?? null, run.packageName ?? null)
      run.diagnostics = () => detectionEnabled && run.lastRefresh?.() && current(run) ? diagnosticsSnapshot(run) : null
      await launchCallback?.(run)
    },
    onChange: () => {
      const run = activeRun()
      if (run?.lastRefresh?.()) {
        void orca.settings.get('agentErrorDetection').then(value => {
          if (current(run) && detectionEnabled !== (value !== false)) { detectionEnabled = value !== false; onChange() }
        }).catch(() => { detectionEnabled = false })
      }
      onChange()
      void devtoolsService?.syncTooling().catch(() => {})
    },
    copyToClipboard: (value) => copyToClipboard(value)
  }
  runService = createRunService(runPorts)
  agentAutoRefresh = createAgentAutoRefresh({
    activity: agentActivity,
    setting: () => orca.settings.get('agentAutoRefresh'),
    tracker: (root) => createChangeTracker(root),
    refresh: (input) => runService.refresh(input),
    onChange: () => { orca.panels?.post?.('agent.changed', {}) },
    log: (message) => orca.log(message),
    agentEventsAvailable: typeof orca.host.has === 'function' && orca.host.has('agents.list'),
    agentBridgeEnabled: async () => await orca.settings.get('agentBridge') !== false,
    verifiedRefresh: verification.schedule
  })

  const startRun = (kindId = 'run') => runService.startRun(kindId)
  const agentIntegration = async (workspaceId: string | null, packageNameValue: string | null) => {
    const state = await (agentAutoRefresh?.state(workspaceId, packageNameValue) ?? Promise.resolve({ workspaceId, packageName: packageNameValue, mode: 'smart' as const, status: 'unavailable' as const, reason: 'Agent refresh is not initialized.', reasonCode: 'no_debug_session' as const, refreshAvailable: false, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: 'unavailable' as const, agentBridge: 'unavailable' as const }))
    return { ...state, features: await agentFeatures() }
  }
  const setAgentRefreshMode = async (value: 'off' | 'reload' | 'smart', workspaceId: string | null) => { agentAutoRefresh?.setMode(value); return agentIntegration(workspaceId, packageName()) }
  const checkWidgetPickerContext = (input: WidgetPickerContextInput) => {
    const current = snapshot()
    if (current.workspaceId !== input.workspaceId || current.packageName !== input.packageName || current.logHistory?.historyId !== input.runId) throw new Error('Flutter session changed. Try again.')
  }
  const widgetPickerState = (input: WidgetPickerContextInput): WidgetPickerSnapshot => {
    checkWidgetPickerContext(input)
    return devtoolsService.widgetPicker.snapshot()
  }
  const startWidgetPicker = async (input: WidgetPickerContextInput) => {
    checkWidgetPickerContext(input)
    return devtoolsService.startWidgetPicker()
  }
  const cancelWidgetPicker = async (input: WidgetPickerContextInput) => {
    checkWidgetPickerContext(input)
    await devtoolsService.cancelWidgetPicker()
    return devtoolsService.widgetPicker.snapshot()
  }
  const widgetFeedbackAgents = async (workspaceId: string) => {
    if (workspaceManager.id !== workspaceId) throw new Error('Workspace changed. Try again.')
    return feedbackAgents.list(workspaceId)
  }
  const copyWidgetFeedback = async (input: WidgetFeedbackCopyInput) => {
    checkWidgetPickerContext(input)
    const markdown = formatWidgetFeedbackMarkdown(input.annotations)
    if (!markdown || markdown.length > MAX_MARKDOWN_LENGTH) throw new Error('Feedback is empty or too large.')
    await copyToClipboard(markdown)
  }
  const sendWidgetFeedback = async (input: WidgetFeedbackSendInput) => {
    checkWidgetPickerContext(input)
    const markdown = formatWidgetFeedbackMarkdown(input.annotations)
    if (!markdown || markdown.length > MAX_MARKDOWN_LENGTH) throw new Error('Feedback is empty or too large.')
    const run = activeRun()
    const flags = await agentFeatures()
    const picked = devtoolsService.widgetPicker.snapshot().widget
    const image = visual
    const attach = flags.agentScreenshots && flags.agentWidgetVisualFeedback && image && image.run === run && picked?.visualId === image.id && input.annotations.some(a => a.visualId === image.id)
    const size = picked?.size ? ` (${picked.size.width} × ${picked.size.height} logical px)` : ''
    const note = attach ? `\n\nInspector crop${size}: ${image.path}` : ''
    checkWidgetPickerContext(input)
    return feedbackAgents.send(input.workspaceId, input.agentId, markdown + note, () => !!run && current(run) && (!attach || visual === image))
  }
  const control = (action: string, id = workspaceManager.id) => runService.control(action, id)
  const reloadForSave = (input: { workspaceId: string | null; path: string }) => runService.reloadForSave(input)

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

  devtoolsService = createDevToolsService({
    workspace: async () => { const ws = await workspaceManager.focusedWorkspace(); return { id: ws.id, path: ws.path, workspaceRoot: ws.workspaceRoot, dart: ws.dart, flutter: ws.flutter } },
    currentDevice: () => workspaceManager.preference()?.device?.id ?? null,
    debugSessions: (id) => debugSessions(id),
    startTooling: (ws, cancellation) => toolingAdapter.start(ws, cancellation),
    openTab: options.devtools?.openTab ?? openOrcaTab,
    pageUrl,
    currentRun: (id) => {
      const run = activeRun(id)
      return run ? {
        root: run.root,
        mode: run.mode,
        state: run.state,
        deviceId: run.deviceId,
        links: run.links,
        executable: run.executable,
        done: run.done,
        closed: run.closed,
        runId: run.history.id,
        historyId: run.history.id,
        log: run.log
      } : null
    },
    packageName,
    onWidgetPickerChange: options.onWidgetPickerChange,
    relativePath: (root, file) => relative(root, file).split('\\\\').join('/'),
    widgetPicker: (onSelected, onError) => {
      const run = activeRun()
      visual = undefined
      const enabled = async () => {
        const flags = await agentFeatures()
        return !!run && current(run) && flags.agentScreenshots && flags.agentWidgetVisualFeedback
      }
      const adapter = new WidgetPickerAdapter({
        connect: widgetConnection,
        visual: { enabled, async save(bytes) {
          if (!run?.writeArtifact || !await enabled()) throw new Error('Screenshot unavailable.')
          const { path } = await run.writeArtifact('widget.png', bytes)
          if (!await enabled()) throw new Error('Selection expired.')
          const id = visualId()
          visual = { run, id, path }
          return id
        } },
        onSelected,
        onError
      })
      return { start: (uri) => adapter.start(uri), cancel: () => adapter.cancel() }
    },
    vm: { callExtension, toggle: async (uri, name) => String(await toggleVm(uri, name)), cancelInspect },
    widgetTree: async (uri) => {
      const tree = await fetchWidgetTree(uri, widgetConnection ? { connect: widgetConnection } : {})
      return { workspaceId: null, truncated: tree.truncated, nodes: tree.nodes, root: tree.root }
    },
    isInside,
    preview: (input) => toolingAdapter.preview({ ...input, spawn: commandOverrides.spawn }),
    screenshot: (file, root, deviceId) => takeScreenshot(file, root, deviceId),
    copyUri: options.devtools?.copyUri ?? ((value) => copyToClipboard(value))
  })

  const dispose = () => lifecycle.dispose()

  return {
    init,
    focus,
    agentActivity,
    agentIntegration,
    cliSetup,
    instructionSetup,
    agentSetup,
    setAgentRefreshMode,
    context,
    selectPackage,
    snapshot,
    runCommand,
    devices,
    launchConfigurations: configurationService.configurations,
    selectConfiguration: configurationService.selectConfiguration,
    selectDevice,
    nextDevice: devicesService.nextDevice,
    emulators: devicesService.emulators,
    launchEmulator: devicesService.launchEmulator,
    androidImages: avdService.androidImages,
    prepareAvd: avdService.prepareAvd,
    setGps,
    deviceLogs,
    widgetTree: devtoolsService.widgetTree,
    widgetPicker: devtoolsService.widgetPicker.snapshot,
    widgetPickerState,
    startWidgetPicker,
    cancelWidgetPicker,
    copyWidgetFeedback,
    compare,
    async sendDiagnostic(input: WidgetPickerContextInput & { firstId: number; agentId: string }) {
      checkWidgetPickerContext(input)
      const run = activeRun()
      if (!run || !(await agentFeatures()).agentErrorDetection) throw new Error('Diagnostics unavailable.')
      const item = collectDiagnostics(run).items.find(d => d.firstId === input.firstId)
      if (!item) throw new Error('Error no longer available.')
      return feedbackAgents.send(input.workspaceId, input.agentId, formatDiagnosticsMarkdown([item], {operation:'manual'}), () => current(run) && collectDiagnostics(run).items.some(d => d.firstId === item.firstId))
    },
    sendWidgetFeedback,
    widgetFeedbackAgents,
    inspectWidget: devtoolsService.startWidgetPicker,
    cancelInspectWidget: devtoolsService.cancelWidgetPicker,
    startLogStream,
    stopLogStream,
    sdkInfo: sdkService.info,
    startRun,
    startBuild,
    cancelBuild: buildService.cancel,
    buildOptions: buildService.options,
    openBuildDirectory: buildService.openDirectory,
    localizations: localizationsService.audit,
    releaseChecks,
    tests: testingService.tests,
    startTests,
    cancelTests: testingService.cancel,
    pubOutdated: packagesService.outdated,
    pub,
    writeLaunchConfiguration: configurationService.writeLaunchConfiguration,
    control,
    reloadForSave,
    analyze: projectAnalysis.analyze,
    openFile: projectsService.openFile,
    project: projectsService.project,
    enablePlatform,
    widgetPreview: devtoolsService.widgetPreview,
    openSidebar: devtoolsService.openSidebar,
    openDevToolsPage: devtoolsService.openDevToolsPage,
    vm: devtoolsService.vm,
    screenshot: devtoolsService.screenshot,
    rerun,
    copyUri: devtoolsService.copyUri,
    async openLogEditor(input: RunLogClearInput) {
      const ws = await workspaceManager.focusedWorkspace()
      const current = () => ws.id === input.workspaceId && workspaceManager.id === ws.id && packageName() === input.packageName && runService.output(ws.id, input.packageName)?.history.id === input.runId
      if (!current() || !ws.path || !ws.workspaceRoot) throw new Error('Flutter session changed. Try again.')
      const marker = logEditorMarker(ws.id, input.packageName)
      const target = await prepareLogEditor(ws.workspaceRoot, ws.path, marker)
      if (!current()) throw new Error('Flutter session changed. Try again.')
      await openEditorFile(orca, ws.id, target.file, target.relativePath)
    },
    logEditorContext(marker: string) {
      const workspaceId = workspaceManager.id
      const name = packageName()
      const history = workspaceId && marker === logEditorMarker(workspaceId, name) ? runService.output(workspaceId, name)?.history : null
      const bounds = history?.bounds()
      return { scope: history && workspaceId ? { workspaceId, packageName: name, runId: history.id } : null, clearRevision: bounds?.clearRevision ?? 0, lastId: bounds?.lastId ?? null }
    },
    runLogs: runService.runLogs,
    clearRunLogs: async (input: RunLogClearInput) => { await runService.clearRunLogs(input); return snapshot() },
    copyRunLogs: runService.copyRunLogs,
    allProjects: projectsService.allProjects,
    openInXcode: projectsService.openInXcode,
    openInAndroidStudio: projectsService.openInAndroidStudio,
    dispose
  }
}
