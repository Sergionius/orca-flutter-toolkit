import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, chmod, copyFile, mkdir, readFile, readdir, rm, lstat, writeFile, rename } from 'node:fs/promises'
import { constants } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { CliInstallation, CliInstallationPort, CliInstallationStatus, CliNodeStatus } from '../../application/agent/ports.ts'

const execFileAsync = promisify(execFile)
export const CLI_RUNTIME_FILES = [
  'bin/flutter-toolkit.ts',
  'src/adapters/agent/client.ts',
  'src/adapters/agent/logs.ts',
  'src/adapters/agent/refresh.ts',
  'src/adapters/agent/server.ts',
  'src/contracts/run-logs.ts',
  'src/domain/run/machine-state.ts',
  'src/domain/run/refresh-policy.ts',
] as const
const PLUGIN_ID = 'flutter-toolkit'
const commandName = 'flutter-toolkit'

function pluginRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
}

function nodeVersion(value: string): { major: number; minor: number } | null {
  const match = /^v?(\d+)\.(\d+)/.exec(value.trim())
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null
}

const MIN_NODE_REASON = 'Node.js 22.6 or newer with TypeScript stripping is required.'

type NodeSelection = { path: string; status: CliNodeStatus }

function standardNodePaths(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node', '/opt/local/bin/node']
  if (platform === 'linux') return ['/usr/local/bin/node', '/usr/bin/node', '/opt/node/bin/node']
  return []
}

function nodeCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, runtimePath: string, standardPaths: string[]): string[] {
  const candidates = [runtimePath]
  for (const directory of (env.PATH ?? '').split(delimiter).filter(Boolean)) candidates.push(join(directory, 'node'))
  candidates.push(...standardPaths)
  return [...new Set(candidates.map((candidate) => resolve(candidate)))]
}

async function checkNode(candidate: string, env: NodeJS.ProcessEnv): Promise<CliNodeStatus> {
  try {
    const result = await execFileAsync(candidate, ['--experimental-strip-types', '-e', 'const value: string = process.version; process.stdout.write(value)'], {
      env,
      timeout: 10_000,
    })
    const output = result.stdout.trim()
    const version = nodeVersion(output)
    if (!version || version.major < 22 || (version.major === 22 && version.minor < 6))
      return {
        available: false,
        version: output || 'unknown',
        reason: MIN_NODE_REASON,
      }
    return { available: true, version: output }
  } catch {
    return {
      available: false,
      version: 'unknown',
      reason: 'Candidate is not a compatible Node.js runtime.',
    }
  }
}

async function selectNode(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, runtimePath: string, standardPaths: string[]): Promise<NodeSelection | null> {
  for (const candidate of nodeCandidates(env, platform, runtimePath, standardPaths)) {
    if (!(await canAccess(candidate, constants.X_OK))) continue
    const status = await checkNode(candidate, env)
    if (status.available) return { path: candidate, status }
  }
  return null
}

async function canAccess(path: string, mode = constants.F_OK): Promise<boolean> {
  try {
    await access(path, mode)
    return true
  } catch {
    return false
  }
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function paths(home: string, version: string) {
  const managed = join(home, '.flutter-toolkit', 'cli')
  return {
    managed,
    version: join(managed, version),
    metadata: join(managed, version, 'managed.json'),
    active: join(managed, 'active.json'),
    bin: join(home, '.local', 'bin', commandName),
  }
}

async function commandOnPath(pathValue: string | undefined, bin: string): Promise<string | null> {
  for (const directory of (pathValue ?? '').split(':').filter(Boolean)) {
    const candidate = join(directory, commandName)
    if (await canAccess(candidate, constants.X_OK)) return candidate
  }
  return null
}

async function existingCommand(bin: string): Promise<{
  kind: 'missing' | 'managed' | 'manual' | 'conflict'
  path: string
}> {
  try {
    const info = await lstat(bin)
    if (info.isSymbolicLink()) return { kind: 'manual', path: bin }
    const body = await readFile(bin, 'utf8')
    return body.includes(`Flutter Toolkit managed CLI: ${PLUGIN_ID}`) ? { kind: 'managed', path: bin } : { kind: 'conflict', path: bin }
  } catch {
    return { kind: 'missing', path: bin }
  }
}

async function exists(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

// Refuse a mixed directory rather than deleting an unrecognised file during upgrade.
async function verifyOwnedTree(directory: string, version: string) {
  if (!(await exists(directory))?.isDirectory()) throw new Error('Unowned CLI directory.')
  const metadata = await readJson(join(directory, 'managed.json'))
  if (metadata?.plugin !== PLUGIN_ID || metadata.version !== version || JSON.stringify(metadata.files) !== JSON.stringify(CLI_RUNTIME_FILES))
    throw new Error('Unowned CLI installation.')
  const allowed: string[] = [...CLI_RUNTIME_FILES, 'managed.json']
  async function check(prefix: string): Promise<void> {
    for (const entry of await readdir(join(directory, prefix), {
      withFileTypes: true,
    })) {
      const name = prefix + entry.name
      if (entry.isDirectory() && allowed.some((file) => file.startsWith(name + '/'))) await check(name + '/')
      else if (!entry.isFile() || !allowed.includes(name)) throw new Error('Unrecognised files in CLI installation. Nothing was removed.')
    }
  }
  await check('')
}

async function checkLocation(home: string, target: ReturnType<typeof paths>) {
  for (const path of [join(home, '.flutter-toolkit'), target.managed]) {
    const info = await exists(path)
    if (info && !info.isDirectory()) throw new Error('Unsafe CLI directory.')
  }
  const active = await exists(target.active)
  if (active && (!active.isFile() || (await readJson(target.active))?.plugin !== PLUGIN_ID)) throw new Error('Unowned CLI metadata.')
}

async function verifyRuntime(directory: string, version: string, nodePath: string): Promise<void> {
  const entry = join(directory, 'bin/flutter-toolkit.ts')
  const result = await execFileAsync(nodePath, ['--experimental-strip-types', entry, '--version'], { cwd: directory, timeout: 10_000 })
  if (!result.stdout.trim().includes(version)) throw new Error('Installed CLI returned an unexpected version.')
}

export function createCliInstallation(
  options: {
    home?: () => string
    env?: NodeJS.ProcessEnv
    sourceRoot?: string
    node?: () => Promise<CliNodeStatus>
    platform?: NodeJS.Platform
    workerRuntime?: string
    standardNodePaths?: string[]
  } = {},
): CliInstallationPort {
  const home = options.home ?? homedir
  const env = options.env ?? process.env
  const source = options.sourceRoot ?? pluginRoot()
  const platform = options.platform ?? process.platform
  const runtimePath = options.workerRuntime ?? process.execPath
  const standardPaths = options.standardNodePaths ?? standardNodePaths(platform)
  const nodeCheck = options.node
  const version = '1.9.0'

  async function checkedNode(): Promise<NodeSelection | null> {
    if (nodeCheck) {
      const status = await nodeCheck()
      return { path: runtimePath, status }
    }
    return selectNode(env, platform, runtimePath, standardPaths)
  }

  async function inspect(): Promise<CliInstallationStatus> {
    const currentHome = home()
    const target = paths(currentHome, version)
    const selectedNode = await checkedNode()
    const node = selectedNode?.status ?? {
      available: false,
      version: 'unknown',
      reason: 'No compatible Node.js runtime was found.',
    }
    const command = await existingCommand(target.bin)
    const pathCommand = await commandOnPath(env.PATH, target.bin)
    const active = await readJson(target.active)
    const activeVersion = active?.plugin === PLUGIN_ID && typeof active.version === 'string' && /^\d+\.\d+\.\d+$/.test(active.version) ? active.version : null
    const metadata = activeVersion ? await readJson(join(target.managed, activeVersion, 'managed.json')) : null
    const files = Array.isArray(metadata?.files) ? metadata.files.filter((file): file is string => typeof file === 'string') : []
    const validFiles =
      JSON.stringify(files) === JSON.stringify(CLI_RUNTIME_FILES) &&
      (await Promise.all(files.map((file) => canAccess(join(target.managed, activeVersion!, file))))).every(Boolean)
    const validInstall = metadata?.plugin === PLUGIN_ID && metadata.version === activeVersion && validFiles
    const installedVersion = activeVersion && validInstall ? activeVersion : null
    let state: CliInstallationStatus['state'] = 'absent'
    let reason: string | undefined
    if (platform !== 'darwin' && platform !== 'linux') {
      state = 'unsupported'
      reason = 'The managed CLI currently supports macOS and Linux.'
    } else if (!node.available) {
      state = 'node-unavailable'
      reason = node.reason
    } else if (command.kind === 'manual') {
      state = 'manual'
      reason = `A manual link owns ${target.bin}; it was not replaced. Move or remove that link manually, then retry.`
    } else if (command.kind === 'conflict') {
      state = 'conflict'
      reason = `Another command owns ${target.bin}; inspect the command at that path and move or remove it manually before retrying.`
    } else if (installedVersion && command.kind === 'managed') {
      state = installedVersion === version ? 'installed' : 'outdated'
    } else if (command.kind === 'managed' || activeVersion || installedVersion) state = 'damaged'
    else if (pathCommand && command.kind === 'missing') {
      state = 'conflict'
      reason = `Another flutter-toolkit command is on PATH at ${pathCommand}; inspect or remove it manually before retrying.`
    }
    return {
      state,
      version: installedVersion,
      expectedVersion: version,
      commandPath: target.bin,
      pathCommand,
      node,
      pathReady: (env.PATH ?? '').split(':').includes(dirname(target.bin)),
      reason,
      sourceRoot: source,
    }
  }

  async function install(): Promise<CliInstallation> {
    const before = await inspect()
    if (before.state === 'unsupported') throw new Error(before.reason ?? 'This platform is not supported.')
    if (!before.node.available) throw new Error(before.node.reason ?? 'Node.js is unavailable.')
    if (before.state === 'conflict' || before.state === 'manual') throw new Error(before.reason ?? `Cannot replace ${before.commandPath}.`)
    const selectedNode = await checkedNode()
    if (!selectedNode) throw new Error(before.node.reason ?? 'No compatible Node.js runtime was found.')
    const target = paths(home(), version)
    await checkLocation(home(), target)
    if (await exists(target.version)) await verifyOwnedTree(target.version, version)
    const temporary = join(target.managed, `.tmp-${randomUUID()}`)
    await mkdir(temporary, { recursive: true, mode: 0o700 })
    try {
      for (const file of CLI_RUNTIME_FILES) {
        const sourceFile = join(source, file)
        const destination = join(temporary, file)
        if (!(await canAccess(sourceFile))) throw new Error(`Plugin runtime file is missing: ${file}`)
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
        await copyFile(sourceFile, destination)
      }
      await writeFile(join(temporary, 'managed.json'), JSON.stringify({ plugin: PLUGIN_ID, version, files: CLI_RUNTIME_FILES }, null, 2) + '\n', {
        mode: 0o600,
      })
      await verifyRuntime(temporary, version, selectedNode.path)
      await mkdir(target.managed, { recursive: true, mode: 0o700 })
      const backup = `${target.version}.backup-${randomUUID()}`
      const hadPrevious = await canAccess(target.version)
      const previousActive = await readJson(target.active)
      const stagedBin = `${target.bin}.${randomUUID()}`
      if (hadPrevious) {
        await verifyOwnedTree(target.version, version)
        await rename(target.version, backup)
      }
      try {
        await rename(temporary, target.version)
        await writeFile(target.active, JSON.stringify({ plugin: PLUGIN_ID, version }, null, 2) + '\n', { mode: 0o600 })
        await mkdir(dirname(target.bin), { recursive: true, mode: 0o755 })
        const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
        const wrapper = `#!/bin/sh\n# Flutter Toolkit managed CLI: ${PLUGIN_ID}\nexec ${shellQuote(selectedNode.path)} --experimental-strip-types ${shellQuote(join(target.version, 'bin/flutter-toolkit.ts'))} "$@"\n`
        await writeFile(stagedBin, wrapper, { mode: 0o755, flag: 'wx' })
        await chmod(stagedBin, 0o755)
        const command = await existingCommand(target.bin)
        if (command.kind !== 'managed' && (await exists(target.bin))) throw new Error('CLI command changed during setup.')
        await rename(stagedBin, target.bin)
      } catch (error) {
        await rm(target.version, { recursive: true, force: true })
        if (hadPrevious) await rename(backup, target.version)
        await rm(stagedBin, { force: true })
        if (previousActive) await writeFile(target.active, JSON.stringify(previousActive) + '\n', { mode: 0o600 })
        else await rm(target.active, { force: true })
        throw error
      }
      if (hadPrevious) await rm(backup, { recursive: true })
      if (before.version && before.version !== version) {
        const previous = join(target.managed, before.version)
        const owned = await verifyOwnedTree(previous, before.version).then(
          () => true,
          () => false,
        )
        if (owned) await rm(previous, { recursive: true })
      }
    } catch (error) {
      await rm(temporary, { recursive: true, force: true })
      throw error
    }
    const status = await inspect()
    return {
      status,
      installed: status.state === 'installed',
      message: status.pathReady
        ? 'Flutter Toolkit CLI installed.'
        : `Flutter Toolkit CLI installed at ${status.commandPath}; run export PATH="$HOME/.local/bin:$PATH" in your shell if you want to invoke flutter-toolkit by name.`,
    }
  }

  async function remove(): Promise<CliInstallation> {
    const status = await inspect()
    const target = paths(home(), version)
    if (status.state === 'conflict' || status.state === 'manual') throw new Error(status.reason ?? 'The CLI command is not managed by Flutter Toolkit.')
    if (status.state === 'absent')
      return {
        status,
        installed: false,
        message: 'Flutter Toolkit CLI is not installed.',
      }
    await checkLocation(home(), target)
    await verifyOwnedTree(join(target.managed, status.version ?? version), status.version ?? version)
    await rm(join(target.managed, status.version ?? version), {
      recursive: true,
      force: true,
    })
    await rm(target.active, { force: true })
    if ((await existingCommand(target.bin)).kind === 'managed') await rm(target.bin, { force: true })
    return {
      status: await inspect(),
      installed: false,
      message: 'Flutter Toolkit CLI removed.',
    }
  }

  return { inspect, install, remove, version, runtimeFiles: CLI_RUNTIME_FILES }
}

export type { CliInstallation, CliInstallationPort, CliInstallationStatus, CliNodeStatus }
