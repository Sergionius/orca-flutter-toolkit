// @ts-nocheck
// The launch configuration form of the panel. Text areas hold one item per line; the worker validates
// the entry again before anything is written, so this only shapes what the person typed.
export type ConfigForm = {
  name: string
  program: string
  cwd: string
  deviceId: string
  flutterMode: string
  request: string
  preLaunchTask: string
  toolArgs: string
  args: string
  env: string
}
export type LaunchEntry = Record<string, unknown>

export function emptyForm(name = ''): ConfigForm {
  return { name, program: '', cwd: '', deviceId: '', flutterMode: '', request: 'launch', preLaunchTask: '', toolArgs: '', args: '', env: '' }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
// Nothing is hidden: an item that is not text is shown as JSON, so the person sees what the file holds.
const shown = (item: unknown): string => (typeof item === 'string' ? item : JSON.stringify(item))
const lines = (value: unknown): string => (Array.isArray(value) ? value.map(shown).join('\n') : '')
const pairs = (value: unknown): string =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).map(([key, item]) => `${key}=${shown(item)}`).join('\n')
    : ''

/** The form for an entry as the worker lists it; `null` for a new one. */
export function formFromEntry(entry: LaunchEntry | null | undefined): ConfigForm {
  if (!entry) return emptyForm()
  return {
    name: text(entry.name),
    program: text(entry.program),
    cwd: text(entry.cwd),
    deviceId: text(entry.deviceId),
    flutterMode: text(entry.flutterMode),
    request: entry.request === 'attach' ? 'attach' : 'launch',
    preLaunchTask: text(entry.preLaunchTask),
    toolArgs: lines(entry.toolArgs),
    args: lines(entry.args),
    env: pairs(entry.env)
  }
}

/** The entry the worker validates and writes: empty fields are left out, lines become lists. */
export function configurationFromForm(form: ConfigForm): LaunchEntry {
  const entry: LaunchEntry = { name: form.name.trim(), request: form.request === 'attach' ? 'attach' : 'launch' }
  for (const key of ['program', 'cwd', 'deviceId', 'flutterMode', 'preLaunchTask'] as const) {
    if (form[key].trim()) entry[key] = form[key].trim()
  }
  for (const key of ['toolArgs', 'args'] as const) {
    const items = form[key].split('\n').map((line) => line.trim()).filter(Boolean)
    if (items.length) entry[key] = items
  }
  const env: Record<string, string> = {}
  for (const line of form.env.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const at = line.indexOf('=')
    if (at <= 0) throw new Error(`Environment lines look like KEY=value: "${line}"`)
    env[line.slice(0, at)] = line.slice(at + 1)
  }
  if (Object.keys(env).length) entry.env = env
  return entry
}
