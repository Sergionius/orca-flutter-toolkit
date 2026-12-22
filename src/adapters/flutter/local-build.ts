import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { sep } from 'node:path'
import type { BuildSnapshot, BuildState } from '../../contracts/build.ts'
import type { BuildPlanResult } from './build-plan.ts'

type BuildRunPlan = BuildPlanResult
type BuildPlanSummary = { mode: string; target: string; directory: string }
type SpawnFn = typeof spawn
type NotifyFn = () => void

export class LocalBuild {
  plan: BuildPlanResult | BuildPlanSummary
  notify: NotifyFn
  spawn: SpawnFn
  preTimeout: number
  artifactExists: (path: string) => boolean
  state: BuildState
  lines: string[] = []
  finished: Promise<BuildSnapshot>
  resolve!: (snapshot: BuildSnapshot) => void
  child: ChildProcessWithoutNullStreams | null = null
  timer: NodeJS.Timeout | null = null
  killTimer: NodeJS.Timeout | null = null
  preTimer: NodeJS.Timeout | null = null
  directory: string | null = null
  timedOut = false

  constructor(plan: BuildRunPlan, notify: NotifyFn, start: SpawnFn = spawn, preTimeout = 10 * 60_000, artifactExists: (path: string) => boolean = existsSync) {
    this.plan = plan
    this.notify = notify
    this.spawn = start
    this.preTimeout = preTimeout
    this.artifactExists = artifactExists
    this.state = 'building'
    this.finished = new Promise((resolve) => { this.resolve = resolve })
  }

  snapshot(): BuildSnapshot {
    return { target: this.plan.target, mode: this.plan.mode, state: this.state, logs: this.lines.slice(-24), directory: this.state === 'success' ? this.directory : null }
  }

  start(preparing = Boolean((this.plan as BuildRunPlan).preCommand)): void {
    const { env, file, argv, cwd, preCwd, preCommand } = this.plan as BuildRunPlan
    // A pre-launch task that never ends must not hold the workspace forever.
    clearTimeout(this.preTimer as NodeJS.Timeout)
    if (preparing) {
      this.preTimer = setTimeout(() => {
        if (this.child && this.state === 'building') {
          this.timedOut = true
          this.signal('SIGTERM')
        }
      }, this.preTimeout)
      this.preTimer.unref()
    }
    const options: SpawnOptions = { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = (preparing
        ? this.spawn(preCommand as string, [], { ...options, cwd: preCwd, env: { ...process.env, ...env }, shell: true })
        : this.spawn(file, argv, { ...options, cwd, env: { ...process.env, ...env } })) as unknown as ChildProcessWithoutNullStreams
    } catch (error) { this.finish('failed', (error as Error).message); return }
    this.child = proc
    for (const stream of [proc.stdout, proc.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (text: string) => {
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

  finish(state: BuildState, message?: string): void {
    clearTimeout(this.timer as NodeJS.Timeout)
    clearTimeout(this.killTimer as NodeJS.Timeout)
    clearTimeout(this.preTimer as NodeJS.Timeout)
    if (message) this.lines.push(message.slice(0, 400))
    this.state = state
    this.child = null
    const { mode, target, directory, artifactPath, cwd } = this.plan as BuildRunPlan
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
  signal(name: NodeJS.Signals | string): void {
    const proc = this.child
    if (!proc || !proc.pid || proc.exitCode != null || proc.signalCode != null) return
    try {
      if (process.platform === 'win32') proc.kill(name as NodeJS.Signals)
      else process.kill(-proc.pid, name as NodeJS.Signals)
    } catch { /* the process may already be gone */ }
    if (name === 'SIGTERM') {
      clearTimeout(this.killTimer as NodeJS.Timeout)
      this.killTimer = setTimeout(() => this.signal('SIGKILL'), 5000)
      this.killTimer.unref()
    }
  }

  cancel(): void {
    if (!this.child || this.state !== 'building') return
    this.state = 'cancelling'
    this.signal('SIGTERM')
    this.notify()
  }
}
