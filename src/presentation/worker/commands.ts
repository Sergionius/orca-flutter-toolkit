import type { OrcaAPI } from '../../orca-ambient.ts'

export type TerminalCommand = { tool: string; title: string; args: string; enter?: boolean }

const TERMINAL_COMMANDS: Record<string, TerminalCommand> = {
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
  buildRunner: { tool: 'dart', title: 'Flutter: build_runner', args: 'run build_runner build --delete-conflicting-outputs' },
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

type WorkerSession = {
  runCommand(command: TerminalCommand): unknown
  vm(action: string): unknown
  openDevToolsPage(): unknown
  screenshot(): unknown
  startRun(kind: string): unknown
  control(action: string): unknown
  nextDevice(): unknown
  rerun(): unknown
  copyUri(kind: string): unknown
  allProjects(action: string): unknown
  openInXcode(): unknown
  openInAndroidStudio(): unknown
  widgetPreview(): unknown
  openSidebar(): unknown
}

export type WorkerActions = Record<string, () => unknown>

export function createWorkerCommands(session: WorkerSession, isTabUnavailable: (error: unknown) => error is { externalUrl?: string; message: string } = (_error): _error is never => false) {
  const actions: WorkerActions = {
    ...Object.fromEntries(Object.entries(TERMINAL_COMMANDS).map(([id, command]) => [id, () => session.runCommand(command)])),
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

  const panelAction = async (action: () => unknown): Promise<{ message: string | null; externalUrl?: string }> => {
    try {
      return { message: ((await action()) as string | null | undefined) ?? null }
    } catch (error) {
      if (!isTabUnavailable(error) || !error.externalUrl) throw error
      return { message: error.message, externalUrl: error.externalUrl }
    }
  }

  return { actions, panelAction, register: (orca: OrcaAPI) => {
    for (const [id, action] of Object.entries(actions)) orca.commands.register(`flutter.${id}`, action)
  } }
}
