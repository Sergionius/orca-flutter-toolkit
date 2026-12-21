// @ts-nocheck
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { join as joinPath, sep } from 'node:path'
import { launchPlan } from './launch-plan.ts'

// Every target Flutter builds locally, with the folder it needs in the project and where its output lands.
// `modes`: what the target accepts; `hosts`: where it can run at all.
const targets = {
  apk: { command: 'apk', directory: 'build/app/outputs/flutter-apk', folder: 'android', modes: ['debug', 'release'] },
  aab: { command: 'appbundle', directory: 'build/app/outputs/bundle', folder: 'android', modes: ['release'] },
  ipa: { command: 'ipa', directory: 'build/ios/ipa', folder: 'ios', modes: ['release'], hosts: ['darwin'] },
  ios: { command: 'ios', directory: 'build/ios/iphoneos', folder: 'ios', modes: ['debug', 'release'], hosts: ['darwin'] },
  web: { command: 'web', directory: 'build/web', folder: 'web', modes: ['release'] },
  macos: { command: 'macos', directory: 'build/macos/Build/Products', folder: 'macos', modes: ['debug', 'release'], hosts: ['darwin'] },
  linux: { command: 'linux', directory: 'build/linux/x64/release/bundle', folder: 'linux', modes: ['debug', 'release'], hosts: ['linux'] },
  windows: { command: 'windows', directory: 'build/windows/x64/runner', folder: 'windows', modes: ['debug', 'release'], hosts: ['win32'] }
}

/** The targets this host can build, each with its modes, for the panel's picker. */
export function buildTargets(platform = process.platform) {
  return Object.entries(targets)
    .filter(([, spec]) => !spec.hosts || spec.hosts.includes(platform))
    .map(([target, spec]) => ({ target, modes: spec.modes }))
}
const sharedFlags = new Set(['--flavor', '-t', '--target', '--dart-define', '--dart-define-from-file', '--build-name', '--build-number'])

// Keep entrypoint, flavor and defines, but never forward device, machine, debugger or deployment flags.
export function buildPlan(ws, config, target, mode, platform = process.platform, exists = () => true) {
  const wanted = Object.hasOwn(targets, target) ? targets[target] : null
  if (!wanted || !['debug', 'release'].includes(mode)) throw new Error('Invalid build target or mode.')
  if (!wanted.modes.includes(mode)) throw new Error(`${target.toUpperCase()} builds take ${wanted.modes.join(' or ')} mode.`)
  if (wanted.hosts && !wanted.hosts.includes(platform)) throw new Error(`${target.toUpperCase()} builds need ${wanted.hosts.map((host) => ({ darwin: 'macOS', linux: 'Linux', win32: 'Windows' })[host]).join(', ')}.`)
  if (!exists(joinPath(ws.path, wanted.folder))) throw new Error(`Enable ${wanted.folder} for this project first: the ${wanted.folder}/ folder is missing.`)
  const plan = launchPlan({ ...config, request: 'launch', deviceId: null }, ws, { args: `run --${mode}`, mode }, null, ws.mode, ws.sdkPath)
  const spec = targets[target]
  const args = plan.argv.slice(plan.argv.indexOf('--machine') + 1)
  const argv = [...(plan.file === 'fvm' ? ['flutter'] : []), 'build', spec.command, `--${mode}`]
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') break
    if (!sharedFlags.has(arg.split('=')[0])) continue
    argv.push(arg)
    if (!arg.includes('=')) {
      const value = args[++i]
      if (!value || value.startsWith('-')) throw new Error(`Missing value for ${arg}`)
      argv.push(value)
    }
  }
  const directory = target === 'linux' ? `build/linux/x64/${mode}/bundle`
    : target === 'windows' ? `build/windows/x64/runner/${mode === 'debug' ? 'Debug' : 'Release'}`
      : target === 'macos' ? `build/macos/Build/Products/${mode === 'debug' ? 'Debug' : 'Release'}` : spec.directory
  return { ...plan, argv, target, directory, artifactPath: joinPath(plan.cwd, directory) }
}

/** The builds remembered per workspace, newest first, one entry per target and mode (the latest). */
export function rememberBuild(history, entry, limit = 10) {
  if (!entry?.target || !entry?.mode) return history ?? []
  const item = { target: entry.target, mode: entry.mode, at: entry.at ?? Date.now(), state: entry.state ?? 'success',
    packageName: entry.packageName ?? null, configuration: entry.configuration ?? null, directory: entry.directory ?? null }
  return [item, ...(history ?? []).filter((previous) => !(previous.target === item.target && previous.mode === item.mode && previous.packageName === item.packageName))].slice(0, limit)
}

export class LocalBuild {
  constructor(plan, notify, start = spawn, preTimeout = 10 * 60_000, artifactExists = existsSync) {
    this.plan = plan
    this.notify = notify
    this.spawn = start
    this.preTimeout = preTimeout
    this.artifactExists = artifactExists
    this.state = 'building'
    this.lines = []
    this.finished = new Promise((resolve) => { this.resolve = resolve })
  }

  snapshot() {
    return { target: this.plan.target, mode: this.plan.mode, state: this.state, logs: this.lines.slice(-24), directory: this.state === 'success' ? this.directory : null }
  }

  start(preparing = Boolean(this.plan.preCommand)) {
    const { env, file, argv, cwd, preCwd, preCommand } = this.plan
    // A pre-launch task that never ends must not hold the workspace forever.
    clearTimeout(this.preTimer)
    if (preparing) {
      this.preTimer = setTimeout(() => {
        if (this.child && this.state === 'building') {
          this.timedOut = true
          this.signal('SIGTERM')
        }
      }, this.preTimeout)
      this.preTimer.unref()
    }
    const options = { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }
    let proc
    try {
      proc = preparing ? this.spawn(preCommand, [], { ...options, cwd: preCwd, env: { ...process.env, ...env }, shell: true })
        : this.spawn(file, argv, { ...options, cwd, env: { ...process.env, ...env } })
    } catch (error) { this.finish('failed', error.message); return }
    this.child = proc
    for (const stream of [proc.stdout, proc.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (text) => {
        if (this.child !== proc) return
        const line = text.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?|wss?):\/\/\S+/g, '[link]').trim()
        if (!line) return
        this.lines.push(line.slice(0, 400))
        if (this.lines.length > 24) this.lines.shift()
        if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.notify() }, 350)
      })
    }
    proc.once('error', (error) => { if (proc === this.child) this.finish('failed', error.message) })
    proc.once('close', (code) => {
      if (proc !== this.child) return
      if (this.timedOut) return this.finish('failed', 'Pre-launch task timed out after 10 minutes.')
      if (this.state === 'cancelling') return this.finish('cancelled')
      if (code !== 0) return this.finish('failed', `${preparing ? 'Pre-launch task' : 'Build'} failed (exit ${code ?? 'signal'}).`)
      if (preparing) this.start(false)
      else this.finish('success')
    })
    this.notify()
  }

  finish(state, message) {
    clearTimeout(this.timer)
    clearTimeout(this.killTimer)
    clearTimeout(this.preTimer)
    if (message) this.lines.push(message.slice(0, 400))
    this.state = state
    this.child = null
    const { mode, target, directory, artifactPath, cwd } = this.plan
    this.directory = null
    if (state === 'success' && artifactPath) {
      try {
        const root = realpathSync(cwd)
        const output = realpathSync(artifactPath)
        if (this.artifactExists(artifactPath) && output.startsWith(root + sep) && statSync(output).isDirectory()) this.directory = artifactPath
      } catch { /* output was removed during validation */ }
    }
    this.plan = { mode, target, directory }
    this.notify()
    this.resolve(this.snapshot())
  }

  // Signals the current child and its process group, then escalates to SIGKILL.
  signal(name) {
    const proc = this.child
    if (!proc || !proc.pid || proc.exitCode != null || proc.signalCode != null) return
    try {
      if (process.platform === 'win32') proc.kill(name)
      else process.kill(-proc.pid, name)
    } catch { /* the process may already be gone */ }
    if (name === 'SIGTERM') {
      clearTimeout(this.killTimer)
      this.killTimer = setTimeout(() => this.signal('SIGKILL'), 5000)
      this.killTimer.unref()
    }
  }

  cancel() {
    if (!this.child || this.state !== 'building') return
    this.state = 'cancelling'
    this.signal('SIGTERM')
    this.notify()
  }
}
