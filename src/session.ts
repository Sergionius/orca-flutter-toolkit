import { exec, execFile, spawn, ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaAPI } from './orca-ambient.ts'
import {
  DEVTOOLS_PAGES,
  isInside,
  enablablePlatforms,
  packageRoots,
  parseExtensionName,
  PLATFORMS,
  parseAnalyze,
  parseDevices,
  parseEmulators,
  validDeviceId
} from './run.ts'
import { killStale, killTree, pageUrl, startTooling } from './dtd.ts'
import { callExtension, cancelInspect, toggle as toggleVm, vmWsUrl, type VmClient } from './vm.ts'
import { launchPlan, type LaunchConfig } from './launch-plan.ts'
import { dartCommand, flutterCommand, sdkInvocation, SDK_MODES } from './sdk.ts'
import { configuredDevice, launchConfigurations as parseLaunchConfigurations, shellQuote, updateLaunchDocument, type LaunchConfiguration } from './launch.ts'
import { FlutterMachine, type MachinePlan } from './machine.ts'
import { releaseChecks as signingChecks } from './signing.ts'
import { TestRun, findTestFiles, testPlan, type TestPlanOptions } from './tests.ts'
import { parseOutdated, pubPlan } from './pub.ts'
import { refreshMode } from './agent.ts'
import { buildTargets, rememberBuild, type BuildHistoryEntry, type BuildSnapshot } from './build.ts'
import { auditArb } from './arb.ts'
import { locationPlan } from './device-tools.ts'
import { deviceLogPlan, nativeLogLines } from './device-logs.ts'
import { logStreamPlan, NativeLogStream } from './log-stream.ts'
import { fetchWidgetTree, type WidgetTreeNode } from './widgets.ts'
import { fvmPin, parseSdkVersion } from './sdk-info.ts'
import { avdCreatePlan, installedImages } from './avd.ts'
import { buildPlan, LocalBuild } from './build.ts'
import { flutterProjects, flutterProjectNames } from './projects.ts'
import type { AvailableDevice, SelectedDevice } from './contracts/devices.ts'
import type { SessionSnapshot } from './contracts/session.ts'
export type { SessionSnapshot } from './contracts/session.ts'

const execAsync = promisify(exec)
const execFileAsync = promisify(execFile) as (
  file: string,
  args: string[],
  options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number; encoding?: 'utf8'; cwd?: string }
) => Promise<{ stdout: string; stderr: string }>

// The `orca` CLI opens a browser tab inside Orca (`orca tab create`). Where it lives depends on the install.
const ORCA_CLIS = [process.env.ORCA_CLI, '/Applications/Orca.app/Contents/Resources/bin/orca', 'orca'].filter((cli): cli is string => Boolean(cli))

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

type DeviceCommands = {
  listDevices?: (ws: unknown) => unknown
  sdkRoot?: () => string | null
  execFile?: typeof execFileAsync
  spawn?: typeof spawn
  killStream?: (pid: number | undefined) => void
}

// Runs the orca CLI (see ORCA_CLIS) and returns its stdout.
async function orcaCli(args: string[]): Promise<string> {
  let last: unknown
  for (const cli of ORCA_CLIS) {
    try {
      return (await execFileAsync(cli, args, { timeout: 20_000, windowsHide: true }) as unknown as { stdout: string }).stdout
    } catch (error) {
      // Only retry discovery. A CLI that responded has already attempted the command.
      if (error instanceof Error && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      last = error
    }
  }
  throw last ?? new Error('orca CLI not found')
}

// A browser tab shows the page title, and DevTools pages have none (the tab would show the url). Waits for the
// page to load, then sets the title and keeps it when the page tries to change it.
async function titleTab(pageId: string, worktree: string | null | undefined, title: string): Promise<void> {
  const where = worktree ? ['--worktree', `path:${worktree}`] : []
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 750))
    const reply = JSON.parse(await orcaCli(['tab', 'list', ...where, '--json']))
    const tabs = reply.result?.tabs ?? []
    const tab = tabs.find((t: { browserPageId: string; loaded: boolean; active: boolean }) => t.browserPageId === pageId)
    if (!tab) return // closed meanwhile
    if (!tab.loaded) continue
    if (!tab.active) await orcaCli(['tab', 'switch', '--page', pageId, ...where])
    const expression = `(() => { const t = ${JSON.stringify(title)}; const set = () => { if (document.title !== t) document.title = t }; set(); new MutationObserver(set).observe(document.head, { childList: true, subtree: true, characterData: true }) })()`
    await orcaCli(['eval', '--expression', expression, ...where])
    return
  }
}

// `worktree` is the workspace folder: without it Orca uses the worktree of the calling process, which is not ours.
// `title` names the tab; it is set after the page loads, without making the caller wait.
export async function openOrcaTab(url: string, opts: { split?: string; worktree?: string | null; title?: string } = {}, cli = orcaCli): Promise<void> {
  const { split, worktree, title } = opts
  const args = ['tab', 'create', '--url', url, '--json', ...(split ? ['--split', split] : []), ...(worktree ? ['--worktree', `path:${worktree}`] : [])]
  let id: string | undefined
  try {
    const reply = JSON.parse(await cli(args))
    if (!reply.ok) throw new Error(reply.error?.code as string)
    id = reply.result?.browserPageId
  } catch (error) {
    const err = error as Error & { stdout?: unknown; stderr?: unknown }
    const disabled = [err.stdout, err.stderr, err.message].some((text) => typeof text === 'string' && text.includes('browser_use_disabled'))
    throw new TabUnavailable(url, disabled)
  }
  if (title && id) void titleTab(id, worktree, title).catch(() => {})
}

// Keep VM service tokens out of error messages, logs and panel text. The user must click to open the link.
export class TabUnavailable extends Error {
  externalUrl: string | undefined
  constructor(url: string, disabled: boolean) {
    super(disabled ? 'Agent Browser Use is off in Orca.' : 'Orca could not open a browser tab.')
    let target: { protocol: string; hostname: string; port: string; username: string; password: string; href: string } | null = null
    try { target = new URL(url) } catch {}
    if (target?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) &&
        target.port && !target.username && !target.password) this.externalUrl = target.href
  }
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
  const params = { workspaceId, title }
  const { terminalId } = await orca.host.call('terminal.create', enter ? { ...params, command: text } : params)
  if (!enter) await orca.host.call('terminal.sendText', { terminalId, text, enter: false })
  await orca.host.call('terminal.focus', { terminalId })
  return terminalId
}

// The command is built only from constants (`flutter`, `fvm flutter`, `dart`, `fvm dart` and fixed arguments),
// so running it through the shell is safe. Used for quick commands whose output the worker reads.
function runHere(command: string, ws: { path: string | null; flutter: string; dart: string }, { timeout = 60_000 }: { timeout?: number } = {}) {
  if (!ws.path) throw new Error('This needs a local workspace')
  return execAsync(command, { cwd: ws.path, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
}

// Inactive workspaces keep their own Flutter process. Only the focused one updates the panel.
export function createSession(orca: OrcaAPI, onChange: () => void, spawnFlutter = spawn, onLaunch: ((run: FlutterMachine) => void) | null = null, deviceCommands: DeviceCommands = {}, widgetConnect: unknown = null) {
  let device: SelectedDevice | null = null
  const runs = new Map<string, FlutterMachine>()
  const builds = new Map<string, LocalBuild>()
  const testRuns = new Map<string, TestRun>()
  const logStreams = new Map<string, NativeLogStream>()
  const building = (id: string) => ['building', 'cancelling'].includes(builds.get(id)?.state as string)
  const lastKind = new Map<string, string>()
  const launching = new Set<string>()

  let workspaceId: string | null = null
  const preferences = new Map<string, PreferencesValue>()
  let discovery: Promise<{ found: string[]; names: Record<string, string> }> | null = null
  let projects: string[] = []
  let projectNames: Record<string, string> = {}
  const packageName = () => projects.includes(preferences.get(workspaceId ?? '')?.packageName ?? '') ? preferences.get(workspaceId ?? '')!.packageName : projects[0]

  async function focusedWorkspace(): Promise<FocusedWorkspace> {
    const ws = await workspaceContext(orca)
    if (ws.id !== workspaceId) throw new Error('Workspace changed. Try again.')
    await discovery
    if (ws.id !== workspaceId) throw new Error('Workspace changed. Try again.')
    const name = packageName()
    const path = name && ws.path ? join(ws.path, name) : ws.path
    return { ...ws, workspaceRoot: ws.path, path, flutter: flutterCommand(path, ws.mode, ws.sdkPath), dart: dartCommand(path, ws.mode, ws.sdkPath) }
  }

  async function context(rescan = false) {
    const id = (await orca.host.call('workspace.readContext', {}))?.workspaceId ?? null
    if (id !== workspaceId || rescan) focus(id, rescan)
    await discovery
    return snapshot()
  }

  async function selectPackage(name: string, id: string) {
    if (id !== workspaceId || !projects.includes(name)) throw new Error('Select a package in the current workspace.')
    if (activeRun() || building(id)) throw new Error('Stop Flutter or the build before switching packages.')
    builds.delete(id)
    await remember(id, { packageName: name, configuration: null })
    return snapshot()
  }
  const activeRun = (id?: string | null) => {
    const run = runs.get(id ?? workspaceId ?? '')
    return run && !run.done ? run : null
  }
  function snapshot(): SessionSnapshot {
    const run = activeRun()
    const output = runs.get(workspaceId ?? '')
    return {
      workspaceId, projects, projectNames, packageName: packageName() ?? null, device, configuration,
      build: builds.get(workspaceId ?? '')?.snapshot() ?? null,
      state: run?.state ?? 'idle', progress: run?.progress ?? '', error: output?.error ?? '',
      canRerun: lastKind.has(workspaceId ?? ''),
      tests: testRuns.get(workspaceId ?? '')?.snapshot() ?? null,
      logStream: logStreams.get(workspaceId ?? '')?.snapshot() ?? null,
      logs: output?.logs.slice(-25).map((line: string) => line.slice(0, 400)) ?? [],
      session: run ? { title: run.title, device: run.device, mode: run.mode, canReload: run.supportsRestart !== false } : null
    }
  }
  let tooling: Promise<unknown> | null = null // Promise of { client, dtd, baseUrl, root, stop }: DTD + DevTools server, started on first use
  let preview: { child: ChildProcess; url: string; root: string } | null = null // { child, url } of `flutter widget-preview start`
  let configuration: string | null = null // name of the .vscode/launch.json entry Run appends args from
  let announced = '' // the debug session last sent to DTD, to send only changes
  let registeredVm: string | null = null

  // Orca can stop the worker without a chance to clean up, so the pids of what we started are kept and killed next time.
  const rememberPids = (pids: Array<number | undefined>) => orca.storage.set('pids', pids.filter((pid): pid is number => pid != null))

  async function init() {
    killStale(await orca.storage.get('pids'))
    await orca.storage.set('pids', [])
    // Do not assign legacy global picks (including preLaunchTask) to an arbitrary project.
    const saved = await orca.storage.get('workspacePreferences')
    for (const [id, value] of Object.entries(saved ?? {})) {
      const v = value as Record<string, unknown>
      const d = v.device
      preferences.set(id, {
        packageName: typeof v.packageName === 'string' ? v.packageName : null,
        device: d && typeof d === 'object' && d !== null && validDeviceId((d as { id: string }).id) && typeof (d as { name: unknown }).name === 'string' ? { id: (d as { id: string }).id, name: (d as { name: string }).name } : null,
        configuration: typeof v.configuration === 'string' ? v.configuration : null
      })
    }
    await context(true)
  }

  function focus(id: string | null, force = false) {
    if (id === workspaceId && !force) return
    workspaceId = id
    projects = []
    projectNames = {}
    const scan = async () => {
      if (!id) return { found: [], names: {} }
      const { workspaces = [] } = await orca.host.call('workspace.list', {})
      const ws = workspaces.find((w: HostWorkspace) => w.id === id)
      const root = ws?.hostId && ws.hostId !== 'local' ? null : ws?.path
      const found = await flutterProjects(root as string | undefined)
      return { found, names: root ? await flutterProjectNames(root as string, found) : {} }
    }
    const pending = scan().catch(() => ({ found: [], names: {} }))
    discovery = pending
    void pending.then(({ found, names }) => {
      if (pending !== discovery) return
      projects = found
      projectNames = names
      onChange()
    })
    device = preferences.get(id ?? '')?.device ?? null
    configuration = preferences.get(id ?? '')?.configuration ?? null
    onChange()
    void syncTooling()
  }

  async function remember(id: string, patch: Partial<PreferencesValue>) {
    const value = { ...preferences.get(id), ...patch }
    preferences.set(id, value as PreferencesValue)
    if (workspaceId === id) {
      device = value.device ?? null
      configuration = value.configuration ?? null
      onChange()
      void syncTooling()
    }
    await orca.storage.set('workspacePreferences', Object.fromEntries(preferences))
  }

  async function runCommand({ tool, title, args, enter }: { tool: string; title: string; args: string; enter?: boolean }) {
    const ws = await focusedWorkspace()
    const cd = ws.path && ws.path !== ws.workspaceRoot ? `cd ${shellQuote(ws.path)} && ` : ''
    const text = `${cd}${ws[tool as keyof typeof ws]} ${args}`
    await openTerminal(orca, ws.id, title, text, { enter: enter !== false })
    return text
  }

  async function devices(workspace?: { id: string; path: string | null; flutter: string; dart: string }): Promise<Device[]> {
    const ws = workspace ?? await focusedWorkspace()
    if (deviceCommands.listDevices) return deviceCommands.listDevices(ws) as Device[]
    const { stdout } = await runHere(`${ws.flutter} devices --machine`, ws)
    return parseDevices(stdout)
  }

  // The Dart and Flutter entries of the workspace's .vscode/launch.json, with their preLaunchTask command.
  function launchList(ws: { path: string | null }): LaunchConfiguration[] {
    if (!ws.path) return []
    const read = (file: string) => {
      try {
        return readFileSync(join(ws.path as string, '.vscode', file), 'utf8')
      } catch {
        return null
      }
    }
    try {
      return parseLaunchConfigurations(read('launch.json'), read('tasks.json'))
    } catch (error) {
      throw new Error(`Invalid .vscode/launch.json or tasks.json: ${(error as Error).message}`)
    }
  }

  const launchFile = (ws: { path: string | null }) => join(ws.path as string, '.vscode', 'launch.json')
  const readLaunch = (ws: { path: string | null }) => {
    try {
      return readFileSync(launchFile(ws), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  async function configurations() {
    const ws = await focusedWorkspace()
    const list = launchList(ws)
    const selected = preferences.get(ws.id)?.configuration
    const envOf = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, String(item)]))
      : {}
    return {
      workspaceId: ws.id,
      configurations: list.map((c) => ({
        name: c.name, program: c.program ?? null, preCommand: c.preCommand,
        deviceId: configuredDevice(c) ?? null, flutterMode: c.flutterMode ?? null,
        request: c.request ?? null, cwd: c.cwd ?? null, preLaunchTask: c.preLaunchTask ?? null,
        toolArgs: Array.isArray(c.toolArgs) ? c.toolArgs : [], args: c.args,
        env: envOf(c.env)
      })),
      selected: list.some((c) => c.name === selected) ? selected : null,
      text: readLaunch(ws)
    }
  }

  // Adds, replaces or removes one entry of the package's .vscode/launch.json. A dry run only returns the
  // file the panel will show; the write follows once the person has seen it.
  async function writeLaunchConfiguration(input: { workspaceId?: string; expected?: string | null; originalName?: string | null; configuration: LaunchConfiguration | null; remove?: boolean; dryRun?: boolean; acceptReformat?: boolean }) {
    const ws = await focusedWorkspace()
    if (!ws.path) throw new Error('Select a local Flutter project first.')
    if (input?.workspaceId !== ws.id) throw new Error('Workspace changed. Try again.')
    const file = launchFile(ws)
    const current = readLaunch(ws)
    if ((input.expected ?? null) !== current) throw new Error('.vscode/launch.json changed on disk. Reopen the editor to see the current file.')
    let result: { text: string; jsonc: boolean; created: boolean; count: number }
    try {
      result = updateLaunchDocument(current, { originalName: input.originalName ?? null, configuration: input.configuration ?? null, remove: input.remove === true })
    } catch (error) {
      throw new Error(`Invalid launch configuration: ${(error as Error).message}`)
    }
    if (input.dryRun === true) {
      const linked = current !== null && lstatSync(file).isSymbolicLink()
      return { text: result.text, jsonc: result.jsonc, created: result.created, count: result.count, linked, linkTarget: linked ? realpathSync(file) : null }
    }
    if (result.jsonc && input.acceptReformat !== true) throw new Error('launch.json has comments or trailing commas. Show the changes, then write to remove them.')
    const target = current === null ? file : realpathSync(file)
    mkdirSync(dirname(target), { recursive: true })
    const temporary = `${target}.${process.pid}.tmp`
    try {
      writeFileSync(temporary, result.text, { mode: 0o644 })
      if (current !== null) chmodSync(temporary, statSync(target).mode & 0o777)
      renameSync(temporary, target)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
    if (input.remove === true) {
      if (preferences.get(ws.id)?.configuration === input.originalName) await remember(ws.id, { configuration: null })
      return { message: `Removed ${input.originalName} from launch.json`, ...await configurations() }
    }
    const name = input.configuration!.name.trim()
    await remember(ws.id, { configuration: name })
    return { message: `Saved ${name} to launch.json`, ...await configurations() }
  }

  async function selectConfiguration(name: string, expectedId?: string) {
    const ws = await focusedWorkspace()
    if (expectedId && expectedId !== ws.id) throw new Error('Workspace changed. Select the configuration again.')
    if (!name) {
      await remember(ws.id, { configuration: null })
      return 'Default configuration'
    }
    const found = launchList(ws).find((c) => c.name === name)
    if (!found) throw new Error(`Launch configuration not found: ${name}`)
    await remember(ws.id, { configuration: found.name })
    return `Configuration: ${found.name}${found.preCommand ? ` (runs \`${found.preCommand}\` before flutter run)` : ''}`
  }

  async function choose(ws: { id: string }, next: { id: string; name: string }) {
    await remember(ws.id, { device: { id: next.id, name: next.name } })
    return `Device: ${next.name}`
  }

  async function selectDevice(id: string, expectedId?: string) {
    const ws = await focusedWorkspace()
    if (expectedId && expectedId !== ws.id) throw new Error('Workspace changed. Select the device again.')
    const found = (await devices(ws)).find((d: Device) => d.id === id)
    if (!found) throw new Error(`Device not found: ${id}`)
    return choose(ws, found)
  }

  async function nextDevice() {
    const ws = await focusedWorkspace()
    const list = await devices(ws)
    if (list.length === 0) throw new Error('No devices found. Start an emulator or connect a device.')
    const at = list.findIndex((d) => d.id === preferences.get(ws.id)?.device?.id)
    return choose(ws, list[(at + 1) % list.length])
  }

  async function emulators() {
    const ws = await focusedWorkspace()
    const { stdout } = await runHere(`${ws.flutter} emulators`, ws)
    return parseEmulators(stdout)
  }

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
    await openTerminal(orca, ws.id, 'Flutter: Create Android Emulator', `${shellQuote(plan.file)} ${plan.args.map(shellQuote).join(' ')}`, { enter: false })
    return 'Review the AVD command in the terminal and press Enter to create it. No SDK packages will be installed.'
  }

  async function launchEmulator(id: string) {
    if (!validDeviceId(id)) throw new Error(`Invalid emulator id: ${id}`)
    return runCommand({ tool: 'flutter', title: 'Flutter: Launch Emulator', args: `emulators --launch ${id}` })
  }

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

  async function setGps(opts: { workspaceId?: string; id?: string; preset?: string } = {}) {
    const { workspaceId: expectedId, id, preset } = opts
    const ws = await focusedWorkspace()
    if (ws.id !== expectedId) throw new Error('Workspace changed. Try again.')
    const device = await verifiedEmulator(ws, id)
    const { file, args } = locationPlan(device, preset)
    await (deviceCommands.execFile ?? execFileAsync)(file, args, { timeout: 10_000, windowsHide: true })
    return 'GPS location set on the selected emulator.'
  }

  async function deviceLogs(opts: { workspaceId?: string; id?: string } = {}) {
    const { workspaceId: expectedId, id } = opts
    const ws = await focusedWorkspace()
    if (ws.id !== expectedId) throw new Error('Workspace changed. Try again.')
    const device = await verifiedEmulator(ws, id)
    const { file, args, source } = deviceLogPlan(device)
    const { stdout } = await (deviceCommands.execFile ?? execFileAsync)(file, args, { timeout: 15_000, maxBuffer: 128 * 1024, windowsHide: true })
    if ((await orca.host.call('workspace.readContext', {}))?.workspaceId !== ws.id || workspaceId !== ws.id || preferences.get(ws.id)?.device?.id !== id) throw new Error('Workspace or emulator changed. Try again.')
    return { workspaceId: ws.id, id, source, lines: nativeLogLines(stdout) }
  }

// Reserved synchronously at the start of startLogStream, so a double click cannot start two streams:
// the second call sees this entry and refuses before any await. Has a snapshot, so state pushes stay safe.
const STARTING: { state: 'starting'; snapshot: () => { state: 'starting'; source: ''; lines: string[]; dropped: number; error: string } } = {
  state: 'starting',
  snapshot: () => ({ state: 'starting', source: '', lines: [], dropped: 0, error: '' })
}

  // A live native log stream owned by the worker; stopped on demand, on dispose and after the device leaves.
  async function startLogStream(opts: { workspaceId?: string; id?: string } = {}) {
    const { workspaceId: expectedId, id } = opts
    const key = typeof expectedId === 'string' ? expectedId : null
    const reserved = key !== null ? logStreams.get(key) : null
    if (reserved && reserved.state !== 'stopped') throw new Error('A log stream is already running in this workspace. Stop it first.')
    if (key !== null) logStreams.set(key, STARTING as unknown as NativeLogStream)
    try {
      const ws = await focusedWorkspace()
      if (ws.id !== expectedId) throw new Error('Workspace changed. Try again.')
      const device = await verifiedEmulator(ws, id)
      const plan = logStreamPlan(device)
      const stream = new NativeLogStream(plan, {
        spawn: deviceCommands.spawn ?? spawn,
        kill: deviceCommands.killStream ?? killTree,
        notify: () => {
          if (workspaceId === ws.id && logStreams.get(ws.id) === stream) onChange()
        }
      })
      logStreams.set(ws.id, stream)
      stream.start()
      if (stream.child?.pid) await rememberPids([...((await orca.storage.get('pids')) as unknown as number[] ?? []), stream.child.pid])
      if (stream.state !== 'running') throw new Error(stream.error || 'The log stream could not start.')
      return 'Streaming native errors from the emulator. Device logs may include other apps and are never sent to an agent.'
    } catch (error) {
      if (key !== null && logStreams.get(key) === STARTING) logStreams.delete(key)
      throw error
    }
  }

  async function stopLogStream(id: string | undefined) {
    const stream = logStreams.get(id ?? workspaceId ?? '')
    if (!stream || typeof stream.stop !== 'function' || stream.state === 'stopped') throw new Error('No log stream is running in this workspace.')
    stream.stop()
    return 'Log stream stopped. The lines stay until the next stream.'
  }

  // Read-only SDK facts for the Tools tab; upgrade and doctor stay terminal commands.
  async function sdkInfo() {
    const ws = await focusedWorkspace()
    if (!ws.path) throw new Error('Select a local Flutter project first.')
    const { stdout } = await runHere(`${ws.flutter} --version --machine`, ws, { timeout: 90_000 })
    return { workspaceId: ws.id, sdk: parseSdkVersion(stdout), fvm: fvmPin(ws.path) }
  }

  // Read-only signing checks for a store release target; a warning, not a certificate.
  async function releaseChecks(target: string, expectedId?: string) {
    const ws = await focusedWorkspace()
    if (expectedId && expectedId !== ws.id) throw new Error('Workspace changed. Check again.')
    return { workspaceId: ws.id, target, checks: ws.path ? signingChecks(ws.path, target) : [] }
  }

  // Test files of the package, and the last or running test run; the tree comes from the reporter while it runs.
  async function tests() {
    const ws = await focusedWorkspace()
    return { workspaceId: ws.id, files: ws.path ? findTestFiles(ws.path) : [], run: testRuns.get(ws.id)?.snapshot() ?? null }
  }

  async function startTests(input: { workspaceId?: string; packageName?: string; scope: unknown; coverage?: boolean; device?: string | null }) {
    const ws = await focusedWorkspace()
    if (!ws.path || !packageName() || ws.id !== input?.workspaceId || packageName() !== input.packageName) throw new Error('Project changed. Refresh and try again.')
    const current = testRuns.get(ws.id)
    if (current?.state === 'running' || current?.state === 'cancelling') throw new Error('Tests are already running in this workspace.')
    const plan = testPlan({ ...(input.scope as TestPlanOptions), coverage: input.coverage === true, device: input.device ?? null, sdk: sdkInvocation('flutter', ws.path, ws.mode, ws.sdkPath) })
    const run = new TestRun(plan, { root: ws.path, start: spawnFlutter, notify: () => {
      if (workspaceId === ws.id && testRuns.get(ws.id) === run) onChange()
    } })
    testRuns.set(ws.id, run)
    run.start()
    return run.snapshot()
  }

  function cancelTests(id: string | undefined) {
    if (!id || id !== workspaceId || testRuns.get(id)?.state !== 'running') throw new Error('No tests are running in this workspace.')
    testRuns.get(id)!.cancel()
    return testRuns.get(id)!.snapshot()
  }

  // Dependencies as pub sees them; the commands that change them run in a terminal the person watches.
  async function pubOutdated() {
    const ws = await focusedWorkspace()
    if (!ws.path) throw new Error('Select a local Flutter project first.')
    const { stdout } = await runHere(`${ws.flutter} pub outdated --json`, ws, { timeout: 110_000 })
    return { workspaceId: ws.id, packages: parseOutdated(stdout) }
  }

  async function pub(action: string, input: unknown) {
    await focusedWorkspace()
    return runCommand(pubPlan(action, input as { names?: unknown; name?: unknown; dev?: unknown }))
  }

  async function localizations() {
    const ws = await focusedWorkspace()
    if (!ws.path || !packageName()) throw new Error('Select a local Flutter package first.')
    return { workspaceId: ws.id, packageName: packageName(), ...auditArb(ws.path) }
  }

  // One storage key per workspace avoids lost updates when two workspaces build concurrently.
  const buildHistoryKey = (id: string) => `buildHistory.${createHash('sha256').update(id).digest('hex')}`
  async function historyFor(id: string) {
    const saved = await orca.storage.get(buildHistoryKey(id))
    if (Array.isArray(saved)) return saved as BuildHistoryEntry[]
    return ((await orca.storage.get('buildHistory')) as Record<string, BuildHistoryEntry[]> | undefined)?.[id] ?? [] // legacy WIP storage, read only
  }

  // The targets this host can build, and the builds remembered for the focused workspace.
  async function buildOptions() {
    const ws = await focusedWorkspace()
    const history = await historyFor(ws.id)
    return { workspaceId: ws.id, targets: buildTargets(), history: history.filter((entry) => entry.packageName === packageName()) }
  }

  async function startBuild(input: { workspaceId: string; packageName: string; target: string; mode: string; configuration: string }) {
    const ws = await focusedWorkspace()
    const name = preferences.get(ws.id)?.configuration ?? null
    if (!ws.path || !packageName() || ws.id !== input.workspaceId || packageName() !== input.packageName || name !== input.configuration) {
      throw new Error('Project or configuration changed. Refresh and try again.')
    }
    if (building(ws.id) || launching.has(ws.id) || activeRun(ws.id)) throw new Error('Stop the current run or build first.')
    const config = name ? launchList(ws).find((c) => c.name === name) : { args: [] }
    if (!config) throw new Error('Select an existing launch configuration.')
    const plan = buildPlan({ ...ws, path: ws.path }, config as LaunchConfig, input.target, input.mode, process.platform, existsSync)
    const job = new LocalBuild(plan, () => {
      if (workspaceId === ws.id && builds.get(ws.id) === job) onChange()
    }, spawnFlutter)
    builds.set(ws.id, job)
    const builtPackage = packageName() as string
    void job.finished.then((result: BuildSnapshot) => rememberBuildResult(ws.id, builtPackage, name, result))
    job.start()
    return job.snapshot()
  }

  // One entry per target and mode, newest build first, kept across worker restarts.
  async function rememberBuildResult(id: string, name: string, configuration: string | null, result: { target: string; mode: string; state: string; directory: string | null }) {
    const history = rememberBuild(await historyFor(id), { target: result.target, mode: result.mode, at: Date.now(), state: result.state,
      packageName: name, configuration, directory: result.directory })
    await orca.storage.set(buildHistoryKey(id), history)
    if (workspaceId === id) onChange()
  }

  async function openBuildDirectory(opts: { workspaceId?: string; packageName?: string; target?: string; mode?: string } = {}) {
    const { workspaceId: expectedId, packageName: expectedPackage, target, mode } = opts
    const ws = await focusedWorkspace()
    if (!ws.path || ws.id !== expectedId || packageName() !== expectedPackage) throw new Error('Project changed. Refresh build history.')
    const entry = (await historyFor(ws.id)).find((item) => item.packageName === expectedPackage && item.target === target && item.mode === mode && item.state === 'success')
    if (!entry?.directory || !isAbsolute(entry.directory)) throw new Error('No verified build directory for this artifact.')
    const root = realpathSync(ws.path)
    let output: string
    try { output = realpathSync(entry.directory) } catch { throw new Error('The build directory no longer exists.') }
    if (!isInside(root, output) || !statSync(output).isDirectory()) throw new Error('The build directory is outside this package or is no longer available.')
    if ((await orca.host.call('workspace.readContext', {}))?.workspaceId !== ws.id || workspaceId !== ws.id) throw new Error('Workspace changed. Try again.')
    const file = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open'
    await (deviceCommands.execFile ?? execFileAsync)(file, [output], { timeout: 10_000, windowsHide: true })
    return 'Opened build directory.'
  }

  function cancelBuild(id: string | undefined) {
    if (!id || id !== workspaceId || !building(id)) throw new Error('No active build in this workspace.')
    builds.get(id)!.cancel()
    return builds.get(id)!.snapshot()
  }

  async function startRun(kindId = 'run') {
    const id = workspaceId
    if (!id) throw new Error('Focus a Flutter workspace first.')
    if (building(id)) throw new Error('Wait for the local build to finish.')
    if (launching.has(id) || activeRun(id)) throw new Error('Flutter is already active in this workspace.')
    launching.add(id)
    try {
      const ws = await focusedWorkspace()
      if (ws.id !== id || !ws.path || !packageName()) throw new Error('Select a local Flutter project first.')
      return await launch({ ...ws, path: ws.path }, kindId)
    } finally {
      launching.delete(id)
    }
  }

  async function launch(ws: { id: string; path: string; workspaceRoot: string | null; mode: string; sdkPath: string; flutter: string; dart: string }, kindId: string) {
    const kind = RUN_KINDS[kindId]
    const { configuration, device: prefDevice } = preferences.get(ws.id) ?? {}
    const chosen = configuration ? launchList(ws).find((c) => c.name === configuration) : null
    if (configuration && !chosen) {
      await remember(ws.id, { configuration: null })
      throw new Error('The saved launch configuration was removed. Select another one or run again for defaults.')
    }
    const plan = launchPlan((chosen ?? { args: [] }) as Parameters<typeof launchPlan>[0], ws, kind, prefDevice, ws.mode, ws.sdkPath)
    const hostPlatformMap = { macos: 'macos', chrome: 'web', linux: 'linux', windows: 'windows' } as Record<string, string>
    const hostPlatform = hostPlatformMap[plan.deviceId as string]
    if (hostPlatform && !existsSync(join(ws.path, hostPlatform))) {
      throw new Error(`${hostPlatform} is not enabled for this project. Select a supported device.`)
    }
    if (plan.deviceId === prefDevice?.id) plan.device = prefDevice?.name
    if (plan.deviceId && [...runs.values()].some((r) => !r.done && r.deviceId === plan.deviceId && r.root === plan.cwd)) {
      throw new Error('This project is already running on that device.')
    }
    const run = new FlutterMachine(plan, () => {
      if (runs.get(ws.id) !== run || workspaceId !== ws.id) return
      onChange()
      void syncTooling()
    }, spawnFlutter)
    runs.set(ws.id, run)
    lastKind.set(ws.id, kindId)
    run.start()
    onChange()
    if (run.done) throw new Error(run.error)
    if (onLaunch) await onLaunch(run)
  }

  async function control(action: string, id = workspaceId) {
    const run = activeRun(id)
    if (!run) throw new Error('Nothing is running in this workspace.')
    const ctx = await orca.host.call('workspace.readContext', {})
    if (ctx?.workspaceId !== id || workspaceId !== id || activeRun(id) !== run) throw new Error('Flutter session changed. Try again.')
    if (action === 'stop') {
      await run.stop()
      if (run.error) throw new Error(run.error)
      return 'Stopped'
    }
    return run.restart(action === 'restart')
  }

  function reloadForSave({ workspaceId: id, path }: { workspaceId: string | null; path: string }) {
    const run = activeRun(id)
    if (!run || run.mode !== 'debug' || !isInside(run.root, path)) return null
    const refresh = async () => {
      if (activeRun(id) === run && run.state === 'running') await run.restart(refresh.fullRestart as boolean, 'save')
    }
    refresh.fullRestart = refreshMode(run.root, [path]) === 'restart'
    refresh.owner = run
    return refresh
  }

  // `dart analyze` exits non-zero when it finds problems, but the report is still on stdout.
  async function analyze() {
    const ws = await focusedWorkspace()
    let stdout = ''
    try {
      ;({ stdout } = await runHere(`${ws.dart} analyze --format=machine`, ws, { timeout: 120_000 }))
    } catch (error) {
      const err = error as { stdout?: string }
      if (typeof err.stdout !== 'string' || err.stdout === '') throw error
      stdout = err.stdout
    }
    const problems = parseAnalyze(stdout).map((p) => ({ ...p, display: relative(ws.path as string, p.file).replaceAll('\\', '/') }))
    return { problems }
  }

  // The panel sends the path, so only files inside the focused workspace are opened.
  async function openFile(file: string) {
    const ws = await focusedWorkspace()
    // Test and problem locations are package-relative; anything else must already be inside the workspace.
    const absolute = typeof file === 'string' && !isAbsolute(file) ? resolve(ws.path ?? '.', file) : file
    if (!ws.path || typeof absolute !== 'string' || !isInside(ws.path, absolute)) {
      throw new Error('That file is not in the focused workspace')
    }
    const shown = relative(ws.path, absolute).replaceAll('\\', '/')
    // shortcut: the docs do not say whether editor.open takes an absolute or a workspace-relative path; try both.
    try {
      await orca.host.call('editor.open', { workspaceId: ws.id, path: absolute })
    } catch {
      await orca.host.call('editor.open', { workspaceId: ws.id, path: shown })
    }
    return `Opened ${shown}`
  }

  // Platforms the project lacks ("Enable web for this project") and DevTools extensions shipped by its packages.
  async function project(platformTypes: string[] = []) {
    const ws = await focusedWorkspace()
    if (!ws.path || !existsSync(join(ws.path, 'pubspec.yaml'))) return { platforms: [], extensions: [] }
    const present = readdirSync(ws.path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    const extensions: string[] = []
    try {
      const dir = join(ws.path, '.dart_tool')
      for (const root of packageRoots(readFileSync(join(dir, 'package_config.json'), 'utf8'), dir)) {
        try {
          const name = parseExtensionName(readFileSync(join(root, 'extension', 'devtools', 'config.yaml'), 'utf8'))
          if (name && !extensions.includes(name)) extensions.push(name)
        } catch {
          // package without an extension
        }
      }
    } catch {
      // no package_config.json yet: pub get has not run
    }
    return { platforms: enablablePlatforms(present, platformTypes), extensions: extensions.sort() }
  }

  // Same steps as Dart-Code enablePlatformType: `flutter config --enable-<p>` if it is set to false,
  // then `flutter create --platforms <p> --empty .` in the project.
  async function enablePlatform(platform: string) {
    if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform: ${platform}`)
    const ws = await focusedWorkspace()
    try {
      const { stdout } = await runHere(`${ws.flutter} config --machine`, ws)
      if (JSON.parse(stdout.slice(stdout.indexOf('{')))[`enable-${platform}`] === false) {
        await runHere(`${ws.flutter} config --enable-${platform}`, ws)
      }
    } catch {
      // keep going: create will say if the platform is unavailable
    }
    return runCommand({ tool: 'flutter', title: `Flutter: Enable ${platform}`, args: `create --platforms ${platform} --empty .` })
  }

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
        async (params: unknown) => (await openDevToolsPage(params as { page?: string; debugSessionId?: string; requiresDebugSession?: boolean }), ok),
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
      await rememberPids((t as { pids: number[] }).pids)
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

  // Tells DTD about the selected device and the debug session, so the sidebar and DevTools follow them.
  async function syncTooling() {
    if (!tooling) return
    let t: { workspaceId: string; client: { postEvent: (name: string, data: unknown) => void; unregisterVmService?: (uri: string) => Promise<void>; registerVmService?: (uri: string, name: string) => Promise<void> } }
    try {
      t = await tooling as { workspaceId: string; client: { postEvent: (name: string, data: unknown) => void; unregisterVmService?: (uri: string) => Promise<void>; registerVmService?: (uri: string, name: string) => Promise<void> } }
    } catch {
      return
    }
    if (t.workspaceId !== workspaceId) return
    const state = JSON.stringify({ d: device?.id, s: debugSessions() })
    if (state === announced) return
    const before = announced ? JSON.parse(announced) as { s: { id: string }[] } : { s: [] }
    announced = state
    t.client.postEvent('deviceSelected', { deviceId: device?.id })
    const [now] = debugSessions()
    const [was] = before.s
    if (now && !was) t.client.postEvent('debugSessionStarted', { debugSession: now })
    else if (now) t.client.postEvent('debugSessionChanged', { debugSession: now })
    else if (was) t.client.postEvent('debugSessionStopped', { debugSessionId: was.id })
    const vm = now?.vmServiceUri ?? null
    if (vm !== registeredVm) {
      const old = registeredVm
      registeredVm = vm
      if (old) await t.client.unregisterVmService?.(old).catch(() => {})
      if (vm) await t.client.registerVmService?.(vm, now.name).catch((e: Error) => orca.log(String(e.message ?? e)))
    }
  }

  async function openSidebar() {
    const t = await ensureTooling() as { baseUrl: string; workspaceRoot: string }
    await openOrcaTab(pageUrl(t.baseUrl, 'editorSidebar', { ide: true }) as string, { split: 'right', worktree: t.workspaceRoot, title: 'Flutter Sidebar' })
    return 'Opened the Flutter sidebar'
  }

  // `page` is a DevTools route: inspector, memory, ..., or <extension>_ext.
  async function openDevToolsPage(opts: { page?: string; debugSessionId?: string; requiresDebugSession?: boolean } = {}) {
    const { page = 'inspector', debugSessionId, requiresDebugSession } = opts
    if (typeof page !== 'string' || !/^[A-Za-z0-9_-]+$/.test(page)) throw new Error(`Invalid DevTools page: ${String(page)}`)
    const t = await ensureTooling() as { workspaceId: string; baseUrl: string; workspaceRoot: string }
    const run = activeRun(t.workspaceId)
    if (t.workspaceId !== workspaceId || (debugSessionId && debugSessionId !== run?.appId)) throw new Error('Flutter session changed.')
    const vm = STATIC_PAGES.includes(page) || !run?.links.vmService ? undefined : (vmWsUrl(run.links.vmService) ?? undefined)
    if (requiresDebugSession && !vm) throw new Error('Run the app first')
    await openOrcaTab(pageUrl(t.baseUrl, page, { vmServiceUri: vm }) as string, { worktree: t.workspaceRoot, title: pageTitle(page) })
    return `Opened DevTools ${page}`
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
    await rememberPids([...((await orca.storage.get('pids')) as unknown as Array<number | undefined> ?? []), child.pid])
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
      for (const line of String(result?.data ?? '').split('\n')) run.log(line)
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
  async function rerun() {
    const id = workspaceId
    const kindId = lastKind.get(id as string)
    if (!kindId) throw new Error('Nothing to rerun. Run the app first.')
    if (activeRun()) await control('stop', id)
    if (workspaceId !== id) throw new Error('Workspace changed during rerun.')
    return startRun(kindId)
  }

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

  // Folders with a pubspec.yaml under the workspace, up to 3 levels deep (Dart-Code projectSearchDepth is 5).
  function projectFolders(root: string, depth = 3) {
    const skip = new Set(['node_modules', 'build', 'ios', 'android', 'macos', 'linux', 'windows', 'web', 'submodules'])
    const found: string[] = []
    const walk = (dir: string, level: number) => {
      if (existsSync(join(dir, 'pubspec.yaml'))) found.push(dir)
      if (level >= depth) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && !skip.has(entry.name)) walk(join(dir, entry.name), level + 1)
      }
    }
    walk(root, 0)
    return found
  }

  const isFlutterProject = (dir: string) => /^\s+sdk:\s*flutter\s*$/m.test(readFileSync(join(dir, 'pubspec.yaml'), 'utf8'))

  // Dart-Code flutter.packages.get.all and flutter.clean.all.
  async function allProjects(task: string) {
    const ws = await focusedWorkspace()
    if (!ws.path) throw new Error('This needs a local workspace')
    const projects = projectFolders(ws.workspaceRoot as string).filter(isFlutterProject)
    if (projects.length === 0) throw new Error('No Flutter projects found in this workspace')
    const args = task === 'clean' ? 'clean' : 'pub get'
    const failed: string[] = []
    for (const dir of projects) {
      try {
        await execAsync(`${ws.flutter} ${args}`, { cwd: dir, timeout: 300_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
      } catch {
        failed.push(basename(dir))
      }
    }
    const done = projects.length - failed.length
    if (failed.length) throw new Error(`flutter ${args} failed in: ${failed.join(', ')} (${done} ok)`)
    return `flutter ${args}: ${done} project${done === 1 ? '' : 's'}`
  }

  // Dart-Code flutter.openInXcode: the iOS workspace, else the macOS one.
  async function openInXcode() {
    if (process.platform !== 'darwin') throw new Error('Xcode is only available on macOS')
    const ws = await focusedWorkspace()
    const target = ['ios', 'macos'].map((p) => join(ws.path ?? '', p, 'Runner.xcworkspace')).find((p) => existsSync(p))
    if (!target) throw new Error('No ios/Runner.xcworkspace or macos/Runner.xcworkspace in this workspace')
    await execFileAsync('open', [target])
    return `Opened ${relative(ws.path as string, target)}`
  }

  // Dart-Code flutter.openInAndroidStudio, with the Android Studio `flutter config` knows about.
  async function openInAndroidStudio() {
    const ws = await focusedWorkspace()
    const android = join(ws.path ?? '', 'android')
    if (!existsSync(android)) throw new Error('No android folder in this workspace')
    const { stdout } = await runHere(`${ws.flutter} config --machine`, ws)
    const dir = JSON.parse(stdout.slice(stdout.indexOf('{')))['android-studio-dir']
    if (typeof dir !== 'string') throw new Error('Android Studio not found. Run: flutter config --android-studio-dir <path>')
    if (process.platform === 'darwin') await execFileAsync('open', ['-a', dirname(dir), android])
    else {
      const studio = join(dir, 'bin', process.platform === 'win32' ? 'studio64.exe' : 'studio.sh')
      if (!existsSync(studio)) throw new Error(`Android Studio not found at ${studio}`)
      const child = spawn(studio, [android], { detached: true, stdio: 'ignore' })
      child.on('error', () => {})
      child.unref()
    }
    return 'Opened android in Android Studio'
  }

  function dispose() {
    for (const build of builds.values()) build.cancel()
    for (const run of testRuns.values()) run.cancel()
    for (const stream of logStreams.values()) if (typeof stream.stop === 'function') stream.stop()
    for (const run of runs.values()) if (!run.done) run.signal('SIGTERM')
    if (preview) killTree(preview.child.pid)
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
    widgetPreview,
    openSidebar,
    openDevToolsPage,
    vm,
    screenshot,
    rerun,
    copyUri,
    allProjects,
    openInXcode,
    openInAndroidStudio,
    dispose
  }
}
