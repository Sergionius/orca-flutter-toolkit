// @ts-nocheck
// `.vscode/launch.json` and `.vscode/tasks.json`: the per-environment run setup Dart-Code uses.
// Orca has no launch contribution point, so the plugin reads the same files and appends the chosen
// configuration's `args` to `flutter run`, running its `preLaunchTask` first. Pure, so it is unit tested.

import { validDeviceId } from './run.ts'

// VS Code reads these files as JSONC: line and block comments, and trailing commas.
export function stripJsonc(text) {
  const out = []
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

export function parseJsonc(text) {
  // Editors save JSON with a byte-order mark at times; JSON.parse does not accept it.
  return JSON.parse(stripJsonc(text.replace(/^\uFEFF/, '')))
}

// The Dart and Flutter entries of launch.json, with the shell command of their preLaunchTask (a label in tasks.json).
export function launchConfigurations(launchText, tasksText) {
  const launch = launchText ? parseJsonc(launchText) : {}
  const tasks = tasksText ? parseJsonc(tasksText) : {}
  const commands = new Map()
  for (const task of Array.isArray(tasks.tasks) ? tasks.tasks : []) {
    if (typeof task?.label === 'string' && typeof task?.command === 'string') commands.set(task.label, [task.command, ...(Array.isArray(task.args) ? task.args.filter((v) => typeof v === 'string').map(shellQuote) : [])].join(' '))
  }
  const list = []
  for (const entry of Array.isArray(launch.configurations) ? launch.configurations : []) {
    const name = entry?.name
    const type = entry?.type
    if (typeof name !== 'string' || typeof type !== 'string' || !/^(dart|flutter)$/i.test(type)) continue
    const args = Array.isArray(entry.args) ? entry.args.filter((a) => typeof a === 'string') : []
    const preLaunchTask = typeof entry.preLaunchTask === 'string' ? entry.preLaunchTask : null
    const config = { name, args, preLaunchTask, preCommand: preLaunchTask ? (commands.get(preLaunchTask) ?? null) : null }
    for (const key of ['program', 'cwd', 'env', 'deviceId', 'toolArgs', 'flutterMode', 'request']) {
      if (entry[key] != null) config[key] = entry[key]
    }
    list.push(config)
  }
  return list
}

const plain = /^[A-Za-z0-9_@%+=:,./-]+$/
export function shellQuote(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid terminal argument in launch configuration')
  if (plain.test(value)) return value
  const quote = process.platform === 'win32' ? "''" : `'\\''`
  return `'${value.replaceAll("'", quote)}'`
}

// Keep the panel's device selector consistent with the Flutter CLI's explicit device flag.
export function configuredDevice(config) {
  const args = [...(Array.isArray(config.toolArgs) ? config.toolArgs : []), ...config.args]
  const index = args.findIndex((arg) => typeof arg === 'string' && /^(?:--device-id|-d)(?:=|$)/.test(arg))
  return index < 0 ? config.deviceId : args[index].split('=')[1] ?? args[index + 1]
}

// --- Editing .vscode/launch.json from the panel ------------------------------------------------------
// The editor sends one entry and the file is rewritten as a whole, so every rule is checked before writing.
// Pure, like the parsing above.

const EDITED_KEYS = ['request', 'program', 'cwd', 'deviceId', 'flutterMode', 'preLaunchTask', 'toolArgs', 'args', 'env']
const RUN_MODES = ['debug', 'profile', 'release']

const singleLine = (value, field) => {
  if (typeof value !== 'string') throw new Error(`${field} must be text`)
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error(`${field} must stay on one line`)
  return value.trim()
}

const insideProject = (value, field) => {
  if (value == null || value === '') return undefined
  const path = singleLine(value, field)
  if (!path) return undefined
  if (path.startsWith('/') || path.startsWith('~') || /^[A-Za-z]:/.test(path) || path.split(/[\\/]/).includes('..')) {
    throw new Error(`${field} must be a path inside the project`)
  }
  return path
}

const listOf = (value, field) => {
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

/** The entry the panel may write: known fields only, empty ones dropped. Throws a message for the panel. */
export function normalizeConfiguration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The configuration must be an object')
  const name = singleLine(input.name, 'Name')
  if (!name) throw new Error('Name is required')
  if (name.length > 120) throw new Error('Name is too long')
  const entry = { name, request: 'launch' }
  if (input.request != null && input.request !== '') {
    if (!['launch', 'attach'].includes(input.request)) throw new Error('Request must be launch or attach')
    entry.request = input.request
  }
  for (const [value, field, key] of [[input.program, 'Entry point', 'program'], [input.cwd, 'Working directory', 'cwd']]) {
    const path = insideProject(value, field)
    if (path) entry[key] = path
  }
  const deviceId = singleLine(input.deviceId ?? '', 'Device')
  if (deviceId) {
    if (!validDeviceId(deviceId)) throw new Error('Device has invalid characters')
    entry.deviceId = deviceId
  }
  const mode = singleLine(input.flutterMode ?? '', 'Mode')
  if (mode) {
    if (!RUN_MODES.includes(mode)) throw new Error('Mode must be debug, profile or release')
    entry.flutterMode = mode
  }
  const task = singleLine(input.preLaunchTask ?? '', 'Pre-launch task')
  if (task) entry.preLaunchTask = task
  for (const [value, field, key] of [[input.toolArgs, 'Flutter arguments', 'toolArgs'], [input.args, 'App arguments', 'args']]) {
    const items = value == null ? undefined : listOf(value, field)
    if (items?.some((item) => MACHINE_FLAG.test(item))) throw new Error(`${field} must not contain --machine: the plugin manages it`)
    if (items) entry[key] = items
  }
  if (input.env != null) {
    if (typeof input.env !== 'object' || Array.isArray(input.env)) throw new Error('Environment must be KEY=value lines')
    const env = {}
    for (const [key, value] of Object.entries(input.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`Invalid environment variable name: ${key}. Fix or remove the line`)
      env[key] = singleLine(value, `Environment ${key}`)
    }
    if (Object.keys(env).length) entry.env = env
  }
  return entry
}

const isPlainJson = (text) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

// The indentation of the first key on its own line; 2 spaces for a new file.
const indentationOf = (text) => {
  const match = /\n([ \t]+)"/.exec(text ?? '')
  return match ? (match[1].includes('\t') ? '\t' : match[1].length) : 2
}

/**
 * The new content of launch.json after adding an entry (`originalName` null), replacing the entry with that
 * name, or removing it. Other entries and top-level fields stay as parsed; the rewritten file is plain JSON.
 */
export function updateLaunchDocument(text, { originalName = null, configuration = null, remove = false }) {
  const exists = typeof text === 'string'
  let document = {}
  if (exists) {
    document = parseJsonc(text)
    if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('launch.json must hold a JSON object')
  }
  const list = Array.isArray(document.configurations) ? [...document.configurations] : []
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
      const kept = Object.fromEntries(Object.entries(list[at]).filter(([key]) => key !== 'name' && !EDITED_KEYS.includes(key)))
      list[at] = { name: entry.name, ...kept, ...Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'name')) }
    }
  }
  const next = { ...document, version: document.version ?? '0.2.0', configurations: list }
  return {
    text: JSON.stringify(next, null, indentationOf(text)) + '\n',
    jsonc: exists && !isPlainJson(text),
    created: !exists,
    count: list.length
  }
}
