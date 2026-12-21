// `.vscode/launch.json` and `.vscode/tasks.json`: the per-environment run setup Dart-Code uses.
// Orca has no launch contribution point, so the plugin reads the same files and appends the chosen
// configuration's `args` to `flutter run`, running its `preLaunchTask` first. Pure, so it is unit tested.

import { validDeviceId } from './run.ts'

// VS Code reads these files as JSONC: line and block comments, and trailing commas.
export function stripJsonc(text: string): string {
  const out: string[] = []
  let inString = false
  let inLine = false
  let inBlock = false
  let commaAt = -1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const next = text[i + 1]
    if (inLine) {
      if (c === '\n') {
        inLine = false
        out.push(c)
      }
      continue
    }
    if (inBlock) {
      if (c === '*' && next === '/') {
        inBlock = false
        i++
      }
      continue
    }
    if (inString) {
      out.push(c)
      if (c === '\\') {
        out.push(next)
        i++
      } else if (c === '"') inString = false
      continue
    }
    if (c === '"') {
      if (commaAt >= 0) out.splice(commaAt, 0, ',')
      commaAt = -1
      inString = true
      out.push(c)
    } else if (c === '/' && next === '/') {
      inLine = true
      i++
    } else if (c === '/' && next === '*') {
      inBlock = true
      i++
    } else if (c === ',') {
      let at = out.length
      while (at > 0 && (out[at - 1] === ' ' || out[at - 1] === '\t' || out[at - 1] === '\n' || out[at - 1] === '\r')) at--
      commaAt = at
    } else if (c === '}' || c === ']') {
      commaAt = -1
      out.push(c)
    } else if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      out.push(c)
    } else {
      if (commaAt >= 0) out.splice(commaAt, 0, ',')
      commaAt = -1
      out.push(c)
    }
  }
  return out.join('')
}

export function parseJsonc(text: string): unknown {
  // Editors save JSON with a byte-order mark at times; JSON.parse does not accept it.
  return JSON.parse(stripJsonc(text.replace(/^\uFEFF/, '')))
}

export type LaunchConfiguration = {
  name: string
  args: string[]
  preLaunchTask: string | null
  preCommand: string | null
  program?: unknown
  cwd?: unknown
  env?: unknown
  deviceId?: unknown
  toolArgs?: unknown
  flutterMode?: unknown
  request?: unknown
}

const shellQuoteForTasks = (value: string): string => shellQuote(value)

// The Dart and Flutter entries of launch.json, with the shell command of their preLaunchTask (a label in tasks.json).
export function launchConfigurations(launchText: string | null, tasksText: string | null): LaunchConfiguration[] {
  const launch = (launchText ? parseJsonc(launchText) : {}) as Record<string, unknown>
  const tasks = (tasksText ? parseJsonc(tasksText) : {}) as Record<string, unknown>
  const commands = new Map<string, string>()
  const taskList = (Array.isArray(tasks.tasks) ? tasks.tasks : []) as Array<Record<string, unknown> | null | undefined>
  for (const task of taskList) {
    if (typeof task?.label === 'string' && typeof task?.command === 'string') {
      const args = Array.isArray(task.args) ? task.args : []
      commands.set(task.label, [task.command, ...args.filter((v): v is string => typeof v === 'string').map(shellQuoteForTasks)].join(' '))
    }
  }
  const list: LaunchConfiguration[] = []
  const configurations = (Array.isArray(launch.configurations) ? launch.configurations : []) as Array<Record<string, unknown> | null | undefined>
  for (const entry of configurations) {
    if (!entry) continue
    const name = entry?.name
    const type = entry?.type
    if (typeof name !== 'string' || typeof type !== 'string' || !/^(dart|flutter)$/i.test(type)) continue
    const args = Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === 'string') : []
    const preLaunchTask = typeof entry.preLaunchTask === 'string' ? entry.preLaunchTask : null
    const config: LaunchConfiguration = { name, args, preLaunchTask, preCommand: preLaunchTask ? (commands.get(preLaunchTask) ?? null) : null }
    const keys = ['program', 'cwd', 'env', 'deviceId', 'toolArgs', 'flutterMode', 'request'] as const
    for (const key of keys) {
      if (entry[key] != null) (config as unknown as Record<string, unknown>)[key] = entry[key]
    }
    list.push(config)
  }
  return list
}

const plain = /^[A-Za-z0-9_@%+=:,./-]+$/
export function shellQuote(value: string): string {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid terminal argument in launch configuration')
  if (plain.test(value)) return value
  const quote = process.platform === 'win32' ? "''" : `'\\''`
  return `'${value.replaceAll("'", quote)}'`
}

// Keep the panel's device selector consistent with the Flutter CLI's explicit device flag.
export function configuredDevice(config: LaunchConfiguration): string | null | undefined {
  const args = [...(Array.isArray(config.toolArgs) ? (config.toolArgs as string[]) : []), ...config.args]
  const index = args.findIndex((arg) => typeof arg === 'string' && /^(?:--device-id|-d)(?:=|$)/.test(arg))
  return index < 0 ? (config.deviceId as string | null | undefined) : (args[index].split('=')[1] ?? args[index + 1])
}

// --- Editing .vscode/launch.json from the panel ------------------------------------------------------
// The editor sends one entry and the file is rewritten as a whole, so every rule is checked before writing.
// Pure, like the parsing above.

const EDITED_KEYS = ['request', 'program', 'cwd', 'deviceId', 'flutterMode', 'preLaunchTask', 'toolArgs', 'args', 'env']
const RUN_MODES: string[] = ['debug', 'profile', 'release']

const singleLine = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} must be text`)
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error(`${field} must stay on one line`)
  return value.trim()
}

const insideProject = (value: unknown, field: string): string | undefined => {
  if (value == null || value === '') return undefined
  const path = singleLine(value, field)
  if (!path) return undefined
  if (path.startsWith('/') || path.startsWith('~') || /^[A-Za-z]:/.test(path) || path.split(/[\\/]/).includes('..')) {
    throw new Error(`${field} must be a path inside the project`)
  }
  return path
}

const listOf = (value: unknown, field: string): string[] | undefined => {
  if (!Array.isArray(value)) throw new Error(`${field} must be a list, one item per line`)
  // Nothing is dropped silently: an item the form cannot show is refused, not removed.
  const items = value.map((item) => {
    if (typeof item !== 'string') throw new Error(`${field} must contain text only`)
    return singleLine(item, field)
  }).filter(Boolean)
  return items.length ? items : undefined
}

// The plugin speaks the machine protocol itself; a flag that switches it off would break every control.
const MACHINE_FLAG = /^--(?:no-?)?machine(?:=|$)/

export type NormalizedLaunchEntry = {
  name: string
  request: string
  program?: string
  cwd?: string
  deviceId?: string
  flutterMode?: string
  preLaunchTask?: string
  toolArgs?: string[]
  args?: string[]
  env?: Record<string, string>
}

/** The entry the panel may write: known fields only, empty ones dropped. Throws a message for the panel. */
export function normalizeConfiguration(input: unknown): NormalizedLaunchEntry {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The configuration must be an object')
  const source = input as Record<string, unknown>
  const name = singleLine(source.name, 'Name')
  if (!name) throw new Error('Name is required')
  if (name.length > 120) throw new Error('Name is too long')
  const entry: Record<string, unknown> = { name, request: 'launch' }
  if (source.request != null && source.request !== '') {
    if (typeof source.request !== 'string' || !['launch', 'attach'].includes(source.request)) throw new Error('Request must be launch or attach')
    entry.request = source.request
  }
  const pairs = [[source.program, 'Entry point', 'program'], [source.cwd, 'Working directory', 'cwd']] as Array<[unknown, string, string]>
  for (const [value, field, key] of pairs) {
    const path = insideProject(value, field)
    if (path) entry[key] = path
  }
  const deviceId = singleLine(source.deviceId ?? '', 'Device')
  if (deviceId) {
    if (!validDeviceId(deviceId)) throw new Error('Device has invalid characters')
    entry.deviceId = deviceId
  }
  const mode = singleLine(source.flutterMode ?? '', 'Mode')
  if (mode) {
    if (!RUN_MODES.includes(mode)) throw new Error('Mode must be debug, profile or release')
    entry.flutterMode = mode
  }
  const task = singleLine(source.preLaunchTask ?? '', 'Pre-launch task')
  if (task) entry.preLaunchTask = task
  const listPairs = [[source.toolArgs, 'Flutter arguments', 'toolArgs'], [source.args, 'App arguments', 'args']] as Array<[unknown, string, string]>
  for (const [value, field, key] of listPairs) {
    const items = value == null ? undefined : listOf(value, field)
    if (items?.some((item) => MACHINE_FLAG.test(item))) throw new Error(`${field} must not contain --machine: the plugin manages it`)
    if (items) entry[key] = items
  }
  if (source.env != null) {
    if (typeof source.env !== 'object' || Array.isArray(source.env)) throw new Error('Environment must be KEY=value lines')
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(source.env as Record<string, unknown>)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`Invalid environment variable name: ${key}. Fix or remove the line`)
      env[key] = singleLine(value, `Environment ${key}`)
    }
    if (Object.keys(env).length) entry.env = env
  }
  return entry as NormalizedLaunchEntry
}

const isPlainJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

// The indentation of the first key on its own line; 2 spaces for a new file.
const indentationOf = (text: string | null | undefined): string | number => {
  const match = /\n([ \t]+)"/.exec(text ?? '')
  return match ? (match[1].includes('\t') ? '\t' : match[1].length) : 2
}

export type LaunchDocumentUpdate = {
  text: string
  jsonc: boolean
  created: boolean
  count: number
}

/**
 * The new content of launch.json after adding an entry (`originalName` null), replacing the entry with that
 * name, or removing it. Other entries and top-level fields stay as parsed; the rewritten file is plain JSON.
 */
export function updateLaunchDocument(
  text: string | null | undefined,
  { originalName = null, configuration = null, remove = false }: { originalName?: string | null; configuration?: unknown; remove?: boolean }
): LaunchDocumentUpdate {
  const exists = typeof text === 'string'
  let document: Record<string, unknown> = {}
  if (exists) {
    const parsed: unknown = parseJsonc(text as string)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('launch.json must hold a JSON object')
    document = parsed as Record<string, unknown>
  }
  const list = (Array.isArray(document.configurations) ? [...(document.configurations as Array<Record<string, unknown>>)] : []) as Array<Record<string, unknown>>
  const at = originalName == null ? -1 : list.findIndex((item) => item?.name === originalName)
  if (originalName != null && at < 0) throw new Error(`Launch configuration not found: ${originalName}`)
  if (remove) {
    list.splice(at, 1)
  } else {
    const entry = normalizeConfiguration(configuration)
    if (list.some((item, i) => i !== at && item?.name === entry.name)) throw new Error(`A configuration named "${entry.name}" already exists`)
    if (at < 0) {
      list.push({ type: 'dart', ...entry })
    } else {
      // What the editor does not show (type, console, Dart-Code's own fields) stays as it is.
      const current = list[at] as Record<string, unknown>
      const kept = Object.fromEntries(Object.entries(current).filter(([key]) => key !== 'name' && !EDITED_KEYS.includes(key)))
      list[at] = { name: entry.name, ...kept, ...Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'name')) }
    }
  }
  const next = { ...document, version: document.version ?? '0.2.0', configurations: list }
  return {
    text: JSON.stringify(next, null, indentationOf(text)) + '\n',
    jsonc: exists && !isPlainJson(text as string),
    created: !exists,
    count: list.length
  }
}
