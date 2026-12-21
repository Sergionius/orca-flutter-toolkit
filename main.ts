import { dirname } from 'node:path'
import type { OrcaAPI } from './src/orca-ambient.ts'
import { serveAgent } from './src/adapters/agent/server.ts'
import { watchRefreshRequests } from './src/adapters/agent/refresh.ts'
import { formatDart } from './src/adapters/flutter/format.ts'
import { dartCommand } from './src/sdk.ts'
import { sdkMode, TabUnavailable } from './src/session.ts'
import { createApplication } from './src/composition.ts'
import { assertCommandInput, assertCommandOutput } from './src/presentation/worker/requests.ts'
import type { CommandInput, CommandOutput, PanelCommandName } from './src/contracts/commands.ts'

// Actions that open a new terminal with one SDK command. `tool` picks `flutter` or `dart` (both FVM-aware).
// `enter: false` types the command and leaves the rest (a name, a package) to the user.
const TERMINAL_COMMANDS: Record<string, { tool: string; title: string; args: string; enter?: boolean }> = {
  createProject: { tool: 'flutter', title: 'Flutter: Create Project', args: 'create ', enter: false },
  doctor: { tool: 'flutter', title: 'Flutter: Doctor', args: 'doctor -v' },
  upgrade: { tool: 'flutter', title: 'Flutter: Upgrade', args: 'upgrade' },
  test: { tool: 'flutter', title: 'Flutter: Test', args: 'test' },
  testCoverage: { tool: 'flutter', title: 'Flutter: Test with Coverage', args: 'test --coverage' },
  pubGet: { tool: 'flutter', title: 'Flutter: Pub Get', args: 'pub get' },
  pubUpgrade: { tool: 'flutter', title: 'Flutter: Pub Upgrade', args: 'pub upgrade' },
  pubUpgradeMajor: { tool: 'flutter', title: 'Flutter: Pub Upgrade (major)', args: 'pub upgrade --major-versions' },
  pubOutdated: { tool: 'flutter', title: 'Flutter: Pub Outdated', args: 'pub outdated' },
  pubAdd: { tool: 'flutter', title: 'Flutter: Pub Add', args: 'pub add ', enter: false },
  buildRunner: {
    tool: 'dart',
    title: 'Flutter: build_runner',
    args: 'run build_runner build --delete-conflicting-outputs'
  },
  genL10n: { tool: 'flutter', title: 'Flutter: Generate Localizations', args: 'gen-l10n' },
  clean: { tool: 'flutter', title: 'Flutter: Clean', args: 'clean' },
  analyze: { tool: 'dart', title: 'Dart: Analyze', args: 'analyze' },
  format: { tool: 'dart', title: 'Dart: Format', args: 'format .' },
  pubAddDev: { tool: 'flutter', title: 'Flutter: Pub Add (dev)', args: 'pub add --dev ', enter: false },
  dartdoc: { tool: 'dart', title: 'Dart: Generate Documentation', args: 'doc' },
  fixApply: { tool: 'dart', title: 'Dart: Fix', args: 'fix --apply' }
}

const VM_ACTIONS = [
  'inspectWidget', 'debugPaint', 'performanceOverlay', 'overridePlatform', 'toggleBrightness',
  'dumpWidgets', 'dumpRenderTree', 'repaintRainbow', 'slowAnimations', 'debugBanner', 'paintBaselines', 'cancelInspectWidget'
]

const STATES: Record<string, { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }> = {
  idle: { label: 'Idle', tone: 'neutral' },
  stopping: { label: 'Stopping', tone: 'warning' },
  starting: { label: 'Starting', tone: 'warning' },
  running: { label: 'Running', tone: 'success' },
  reloading: { label: 'Reloading', tone: 'warning' },
  restarting: { label: 'Restarting', tone: 'warning' }
}

export default async function activate(orca: OrcaAPI) {
  const session = createApplication(orca, changed, { onLaunch: async (run) => {
    try {
      if (await orca.settings.get('agentBridge') === false || run.done) return
      await serveAgent(run)
      if (run.mode === 'debug' && await orca.settings.get('agentRefresh') !== false && !run.done) {
        watchRefreshRequests(run, (error) => orca.log(`Agent refresh: ${(error as Error).message}`))
      }
    } catch (error) {
      orca.log(`Agent bridge: ${(error as Error).message}`)
    }
  } })
  const statusItems = new Map<string, string>()

  function changed() {
    const snapshot = session.snapshot()
    const { label, tone } = STATES[snapshot.state] ?? { label: snapshot.state, tone: 'neutral' as const }
    const update = (params: { id: string; text?: string; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'; tooltip?: string; visible?: boolean }) => {
      const key = JSON.stringify(params)
      if (statusItems.get(params.id) === key) return
      statusItems.set(params.id, key)
      return orca.host.call('statusBar.update', params).catch((e: unknown) => {
        statusItems.delete(params.id)
        orca.log(String((e as Error)?.message ?? e))
      })
    }
    const visible = snapshot.projects.length > 0
    void update({ id: 'device', visible, text: (snapshot.session?.device as string | undefined) ?? snapshot.device?.name ?? 'No device' })
    void update({ id: 'state', visible, text: `Flutter: ${label}`, tone })
    orca.panels.post('flutter.state', snapshot as unknown as Parameters<typeof orca.panels.post>[1])
  }

  // Every action is reachable from the command palette (`flutter.<id>`) and from the panel (`flutter.do`).
  const actions = {
    ...Object.fromEntries(
      Object.entries(TERMINAL_COMMANDS).map(([id, command]) => [id, () => session.runCommand(command)])
    ),
    ...Object.fromEntries(VM_ACTIONS.map((id) => [id, () => session.vm(id)])),
    openDevTools: () => session.openDevToolsPage(),
    screenshot: () => session.screenshot(),
    run: () => session.startRun('run'),
    runProfile: () => session.startRun('runProfile'),
    runRelease: () => session.startRun('runRelease'),
    attach: () => session.startRun('attach'),
    stop: () => session.control('stop'),
    hotReload: () => session.control('reload'),
    hotRestart: () => session.control('restart'),
    nextDevice: () => session.nextDevice(),
    rerun: () => session.rerun(),
    copyVmServiceUri: () => session.copyUri('vm'),
    copyDtdUri: () => session.copyUri('dtd'),
    pubGetAll: () => session.allProjects('get'),
    cleanAll: () => session.allProjects('clean'),
    openInXcode: () => session.openInXcode(),
    openInAndroidStudio: () => session.openInAndroidStudio(),
    widgetPreview: () => session.widgetPreview(),
    openSidebar: () => session.openSidebar()
  }

  for (const [id, action] of Object.entries(actions)) orca.commands.register(`flutter.${id}`, action)

  async function panelAction(action: () => unknown): Promise<{ message: string | null; externalUrl?: string }> {
    try {
      return { message: ((await action()) as string | null | undefined) ?? null }
    } catch (error) {
      if (!(error instanceof TabUnavailable) || !error.externalUrl) throw error
      return { message: error.message, externalUrl: error.externalUrl }
    }
  }

  const panelHandle = <K extends PanelCommandName>(name: K, handler: (input: CommandInput<K>) => CommandOutput<K> | Promise<CommandOutput<K>>) => {
    orca.panels.handle(name, async (input) => {
      assertCommandInput(name, input)
      const output = await handler(input)
      assertCommandOutput(name, output)
      return output
    })
  }

  // The panel is a trust boundary: only ids from the table run, never an arbitrary string.
  panelHandle('flutter.do', async (input) => {
    const { id, workspaceId } = (input ?? {}) as { id?: string; workspaceId?: string }
    if (workspaceId && session.snapshot().workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
    if (id === 'runDebug') return panelAction(() => session.startRun('runDebug'))
    if (!id || !Object.hasOwn(actions, id)) throw new Error(`Unknown Flutter command: ${String(id)}`)
    return panelAction(actions[id as keyof typeof actions])
  })
  panelHandle('flutter.build', (input) => session.startBuild(input as { workspaceId: string; packageName: string; target: string; mode: string; configuration: string }))
  panelHandle('flutter.cancelBuild', (input) => session.cancelBuild((input as { workspaceId?: string } | undefined)?.workspaceId))
  panelHandle('flutter.buildOptions', () => session.buildOptions())
  panelHandle('flutter.openBuildDirectory', (input) => session.openBuildDirectory(input as { workspaceId?: string; packageName?: string; target: string; mode: string }))
  panelHandle('flutter.localizations', () => session.localizations())
  panelHandle('flutter.releaseChecks', (input) => {
    const { target, workspaceId } = (input ?? {}) as { target?: string; workspaceId?: string }
    return session.releaseChecks(target as string, workspaceId)
  })
  panelHandle('flutter.tests', () => session.tests())
  panelHandle('flutter.startTests', (input) => session.startTests(input as { workspaceId?: string; packageName?: string; scope: unknown; coverage?: boolean; device?: string | null }))

  panelHandle('flutter.cancelTests', (input) => session.cancelTests((input as { workspaceId?: string } | undefined)?.workspaceId))
  panelHandle('flutter.pubOutdated', () => session.pubOutdated())
  panelHandle('flutter.pub', (input) => {
    const { action, ...rest } = (input ?? {}) as { action?: string } & Record<string, unknown>
    return session.pub(action as string, rest)
  })
  panelHandle('flutter.context', (input) => session.context((input as { rescan?: unknown } | undefined)?.rescan === true))
  panelHandle('flutter.selectPackage', (input) => {
    const { name, workspaceId } = (input ?? {}) as { name?: string; workspaceId?: string }
    return session.selectPackage(name as string, workspaceId as string)
  })
  panelHandle('flutter.devices', async () => ({ devices: await session.devices(), ...session.snapshot() }))
  panelHandle('flutter.launchConfigurations', () => session.launchConfigurations())
  panelHandle('flutter.selectConfiguration', async (input) => {
    const { name, workspaceId } = (input ?? {}) as { name?: string; workspaceId?: string }
    return { message: await session.selectConfiguration(name as string, workspaceId) }
  })
  panelHandle('flutter.writeLaunchConfiguration', (input) => session.writeLaunchConfiguration(input as Parameters<typeof session.writeLaunchConfiguration>[0]))
  panelHandle('flutter.selectDevice', async (input) => {
    const { id, workspaceId } = (input ?? {}) as { id?: string; workspaceId?: string }
    return { message: await session.selectDevice(id as string, workspaceId) }
  })
  panelHandle('flutter.emulators', async () => ({ emulators: await session.emulators() }))
  panelHandle('flutter.androidImages', () => session.androidImages())
  panelHandle('flutter.prepareAvd', (input) => session.prepareAvd(input as { workspaceId?: string; image?: string; name?: string }))
  panelHandle('flutter.launchEmulator', async (input) => {
    const { id } = (input ?? {}) as { id?: string }
    return { message: await session.launchEmulator(id as string) }
  })
  panelHandle('flutter.setGps', async (input) => ({ message: await session.setGps(input as { workspaceId?: string; id?: string; preset?: string }) }))
  panelHandle('flutter.deviceLogs', (input) => session.deviceLogs(input as { workspaceId?: string; id?: string }))
  panelHandle('flutter.widgetTree', () => session.widgetTree())
  panelHandle('flutter.startLogStream', (input) => session.startLogStream(input as { workspaceId?: string; id?: string }))
  panelHandle('flutter.stopLogStream', (input) => session.stopLogStream((input as { workspaceId?: string } | undefined)?.workspaceId))
  panelHandle('flutter.sdkInfo', () => session.sdkInfo())
  panelHandle('flutter.openDevToolsPage', (input) => {
    const { page } = (input ?? {}) as { page?: string }
    return panelAction(() => session.openDevToolsPage({ page }))
  })
  panelHandle('flutter.project', (input) => session.project((input as { platformTypes?: string[] } | undefined)?.platformTypes))
  panelHandle('flutter.enablePlatform', async (input) => {
    const { platform } = (input ?? {}) as { platform?: string }
    return { message: await session.enablePlatform(platform as string) }
  })
  panelHandle('flutter.analyze', () => session.analyze())
  panelHandle('flutter.openFile', async (input) => {
    const { path } = (input ?? {}) as { path?: string }
    return { message: await session.openFile(path as string) }
  })

  // Runs on an explicit save from an editor tab (not autosave), before the file is written.
  const reloadTimers = new Map<string, { timer: NodeJS.Timeout; reload: (() => Promise<void>) & { fullRestart?: boolean; owner?: unknown } }>()
  orca.hooks.on('editor.save.before', async (event, next) => {
    if (!event.path.endsWith('.dart')) return
    const reload = session.reloadForSave(event as { workspaceId: string | null; path: string })
    let result
    if ((await orca.settings.get('formatOnSave')) === true) {
      const dir = dirname(event.path)
      const formatted = await formatDart(dartCommand(dir, await sdkMode(orca), (await orca.settings.get('flutterSdkPath') as string | undefined) ?? ''), event.text, dir)
      if (formatted !== null && formatted !== event.text) result = next({ ...event, text: formatted })
    }
    if (reload && (await orca.settings.get('hotReloadOnSave')) !== false) {
      const key = event.workspaceId as string
      const previous = reloadTimers.get(key)
      clearTimeout(previous?.timer)
      if (previous && previous.reload.owner === reload.owner && previous.reload.fullRestart) reload.fullRestart = true
      const timer = setTimeout(() => {
        reloadTimers.delete(key)
        reload().catch((e: unknown) => orca.log(String((e as Error)?.message ?? e)))
      }, 700)
      reloadTimers.set(key, { timer, reload })
    }
    return result
  })

  // Orca stops the worker with a signal when the plugin reloads; `exit` does not fire then, and the
  // managed processes must not outlive the worker that owned them.
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    session.dispose()
  }
  process.once('exit', stop)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(signal, () => {
      stop()
      // Installing a handler removes the default action: end the process unless something else will.
      if (process.listenerCount(signal) === 1) process.exit(128)
    })
  }
  await session.init()
  orca.events.on('workspace.changed', ({ context }) => session.focus(context?.workspaceId ?? null))
}
