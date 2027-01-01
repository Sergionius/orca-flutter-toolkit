import { execFile, spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ScreenshotArtifact } from '../../application/run/ports.ts'
import { validDeviceId } from '../../domain/devices/devices.ts'
import { pngSize, verifiedImageSize } from '../node/image-file.ts'

export type ExecFn = (file: string, args: string[], options: { cwd: string; timeout: number }) => Promise<unknown>
const defaultExec: ExecFn = (file, args, options) => new Promise((resolve, reject) => {
  execFile(file, args, options, (error, stdout) => error ? reject(new Error(`Screenshot failed: ${String(error.message).split('\n')[0].slice(0, 200)}`)) : resolve(stdout))
})
// Screenshots the agent may still read, widget images of one selection, and a Figma compare: bounded.
export const MAX_ARTIFACTS = 12
import { vmWsUrl } from '../devtools/vm.ts'
import { cleanApplicationLog, cleanMachineText, completedRestartState, interpretMachineMessage, restartState, type MachineMessage, type MachineState } from '../../domain/run/machine-state.ts'
import { machineRequest, restartSucceeded, type RestartResult } from '../../domain/run/requests.ts'
import { classifyRunLog, createRunLogHistory } from '../../domain/run/logs.ts'
import type { ManagedRun } from '../../application/run/ports.ts'

type SpawnFn = typeof spawn
type NotifyFn = () => void
type AnyRecord = Record<string, unknown>

export type MachinePlan = {
  file: string
  argv: string[]
  cwd: string
  env: Record<string, string | undefined>
  mode: string
  workspaceId?: string
  packageName?: string | null
  deviceId: string | null | undefined
  device?: string | null
  attach?: boolean
  preCommand?: string
  preCwd?: string
}

type PendingEntry = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

// Flutter also forwards application output as plain stdout or daemon.logMessage.
const isFlutterOutput = (text: unknown) => typeof text === 'string' && /^\s*(?:flutter|I\/flutter\s*\(\s*\d+\))\s*:/i.test(text)

// One child, request sequence and app ID per workspace. Plain text is output only, never state.
export class FlutterMachine implements ManagedRun {
  plan: MachinePlan | null
  notify: NotifyFn
  spawn: SpawnFn
  timeout: number
  preTimeout: number
  root: string
  executable: string
  mode: string
  workspaceId?: string
  packageName?: string | null
  title: string
  deviceId: string | null
  device: string | null
  state: MachineState
  progress: string
  readonly history = createRunLogHistory(randomUUID())
  get logs(): readonly string[] { return this.history.logs }
  links: { vmService?: string; vmServiceSource?: string }
  error: string
  sequence: number
  pending: Map<string | number, PendingEntry>
  closed: Promise<void>
  resolveClosed!: () => void
  appId: string | null = null
  started = false
  supportsRestart = false
  lastError?: string
  stopError?: string
  child: ChildProcessWithoutNullStreams | null = null
  preTimer: NodeJS.Timeout | null = null
  killTimer: NodeJS.Timeout | null = null
  logTimer: NodeJS.Timeout | null = null
  done = false
  // Run-scoped, private (0700) temporary files shared with agents: screenshots and widget images.
  // They live as long as the Run and are removed when it ends.
  private artifactDir?: Promise<string>
  private readonly artifactFiles = new Set<string>()
  private readonly exec: ExecFn

  private async artifacts(): Promise<string> {
    this.artifactDir ??= mkdtemp(join(tmpdir(), 'flutter-toolkit-'))
    const dir = await this.artifactDir
    if (this.done) throw new Error('Flutter session ended.')
    return dir
  }

  /** Keeps the newest files only, so a long session cannot fill the temp directory. */
  private async track(path: string): Promise<void> {
    if (this.done) { await rm(path, { force: true }); throw new Error('Flutter session ended.') }
    this.artifactFiles.add(path)
    while (this.artifactFiles.size > MAX_ARTIFACTS) {
      const oldest = this.artifactFiles.values().next().value as string
      this.artifactFiles.delete(oldest)
      await rm(oldest, { force: true }).catch(() => {})
    }
  }

  async captureScreenshot(): Promise<ScreenshotArtifact> {
    if (this.done || !this.started || !validDeviceId(this.deviceId)) throw new Error('Screenshot is unavailable: the Run has no device.')
    const path = join(await this.artifacts(), `screen-${randomUUID()}.png`)
    const commandArgs = [...(this.executable === 'fvm' ? ['flutter'] : []), 'screenshot', '--out', path, '-d', this.deviceId]
    try {
      await this.exec(this.executable, commandArgs, { cwd: this.root, timeout: 30_000 })
      const size = await verifiedImageSize(path, 10 * 1024 * 1024)
      await this.track(path)
      return { path, bytes: size, workspaceId: this.workspaceId ?? null, packageName: this.packageName ?? null }
    } catch {
      await rm(path, { force: true }).catch(() => {})
      throw new Error('Screenshot is unavailable for this device.')
    }
  }

  async writeArtifact(name: string, bytes: Uint8Array): Promise<ScreenshotArtifact> {
    if (this.done) throw new Error('The Run has ended.')
    if (!/^[a-z0-9][a-z0-9-]{0,40}\.png$/.test(name) || bytes.length < 8 || bytes.length > 10 * 1024 * 1024) throw new Error('Invalid image artifact.')
    pngSize(bytes)
    const path = join(await this.artifacts(), `${randomUUID()}-${name}`)
    await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
    await this.track(path)
    return { path, bytes: bytes.length, workspaceId: this.workspaceId ?? null, packageName: this.packageName ?? null }
  }

  private async releaseArtifacts(): Promise<void> {
    const dir = this.artifactDir
    this.artifactDir = undefined
    this.artifactFiles.clear()
    if (dir) await dir.then(path => rm(path, { recursive: true, force: true })).catch(() => {})
  }

  constructor(plan: MachinePlan, notify: NotifyFn, start: SpawnFn = spawn, timeout = 90000, preTimeout = 10 * 60_000, exec: ExecFn = defaultExec) {
    this.plan = plan
    this.notify = notify
    this.spawn = start
    this.exec = exec
    this.timeout = timeout
    this.preTimeout = preTimeout
    this.root = plan.cwd
    this.executable = plan.file
    this.mode = plan.mode
    this.workspaceId = plan.workspaceId
    this.packageName = plan.packageName ?? null
    this.title = plan.attach ? 'Attach' : 'Run'
    this.deviceId = plan.deviceId ?? null
    this.device = plan.device ?? plan.deviceId ?? null
    this.state = 'starting'
    this.progress = plan.preCommand ? 'Preparing project' : 'Starting Flutter'
    this.links = {}
    this.error = ''
    this.sequence = 0
    this.pending = new Map()
    this.closed = new Promise((resolve) => { this.resolveClosed = resolve })
  }

  start(): void {
    const { preCommand, preCwd } = this.plan as MachinePlan
    if (preCommand) this.launch(preCommand, [], { cwd: preCwd, env: { ...process.env, ...(this.plan as MachinePlan).env }, shell: true }, true)
    else this.launchFlutter()
  }

  launchFlutter(): void {
    const { file, argv, cwd, env } = this.plan as MachinePlan
    this.progress = 'Starting Flutter'
    this.launch(file, argv, { cwd, env: { ...process.env, ...env } }, false)
  }

  launch(file: string, args: string[], options: SpawnOptions, preparing: boolean): void {
    let child: ChildProcessWithoutNullStreams
    try {
      child = this.spawn(file, args, { ...options, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams
    } catch (error) {
      this.finish((error as Error).message)
      return
    }
    this.child = child
    if (preparing) {
      this.preTimer = setTimeout(() => this.abort('Pre-launch task timed out after 10 minutes.'), this.preTimeout)
      this.preTimer.unref?.()
    }
    child.once('error', (error) => { if (child === this.child) this.finish(error.message) })
    child.stdin.on('error', (error) => {
      if (child === this.child && this.state !== 'stopping') this.abort(error.message)
    })
    if (preparing) child.stdin.end()
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line: string) => {
        if (this.child !== child || this.done) return
        if (!preparing && stream === child.stdout && line.startsWith('[')) {
          let batch: unknown
          try { batch = JSON.parse(line) } catch { /* ordinary tool output */ }
          if (Array.isArray(batch) && batch.length && batch.every((m: AnyRecord) => m && (m.event || m.id != null))) {
            for (const message of batch as MachineMessage[]) this.receive(message)
            return
          }
        }
        this.log(line, false, !preparing && isFlutterOutput(line))
      })
    }
    child.once('close', (code, signal) => {
      if (this.child !== child || this.done) return
      clearTimeout(this.preTimer as NodeJS.Timeout)
      if (this.state === 'stopping') return this.finish(this.stopError)
      if (preparing && code === 0) return this.launchFlutter()
      const failed = code !== 0 || !this.started
      const reason = `${preparing ? 'Pre-launch task' : 'Flutter'} exited (${signal ?? code})`
      this.finish(failed ? this.lastError || this.logs.at(-1) || reason : '')
    })
  }

  log(text: unknown, error = false, application = false): void {
    const line = application ? cleanApplicationLog(text, this.links.vmService) : cleanMachineText(text)
    if (!line) return
    if (error) this.lastError = cleanMachineText(line)
    this.history.add(line, classifyRunLog(line, error))
    if (!this.logTimer) this.logTimer = setTimeout(() => { this.logTimer = null; this.notify() }, 300)
  }

  receive(message: MachineMessage): void {
    if (this.done) return
    if (message.id != null) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      const failure = message.error as AnyRecord | string | undefined
      if (message.error != null) pending.reject(new Error(cleanMachineText(typeof failure === 'object' && failure ? failure.message : failure)))
      else pending.resolve(message.result)
      return
    }
    const event = interpretMachineMessage(message, this.appId)
    switch (event.kind) {
      case 'ignore': return
      case 'app.start':
        this.appId = event.appId
        this.mode = event.mode ?? this.mode
        this.deviceId = event.deviceId ?? this.deviceId
        this.device ??= this.deviceId ?? null
        this.supportsRestart = event.supportsRestart
        break
      case 'app.debugPort': {
        const uri = event.uri ? vmWsUrl(event.uri) : null
        if (uri) {
          this.links.vmServiceSource = event.uri ?? undefined
          this.links.vmService = uri
        }
        break
      }
      case 'app.started':
        if (!this.appId || this.state === 'stopping') return
        this.started = true
        this.state = 'running'
        this.progress = ''
        break
      case 'app.progress': this.progress = event.progress; break
      case 'app.log': this.log(event.text, event.error, message.event === 'app.log' || isFlutterOutput(event.text)); return
      case 'app.stop':
        this.stopError = event.error || (!this.started && this.state !== 'stopping' ? this.lastError || 'Flutter stopped before launch' : '')
        this.state = 'stopping'
        this.scheduleKill()
        break
    }
    this.notify()
  }

  request(method: string, params: AnyRecord = {}, timeout: number = this.timeout): Promise<unknown> {
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method}: no confirmation from Flutter`))
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.child?.stdin.write(JSON.stringify([machineRequest(id, method, this.appId, params)]) + '\n')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error as Error)
      }
    })
  }

  async restart(fullRestart: boolean, reason = 'manual'): Promise<string> {
    if (this.state !== 'running' || !this.appId) throw new Error('Wait for Flutter to finish the current operation.')
    if (this.mode !== 'debug' || !this.supportsRestart) throw new Error('This session does not support hot reload or restart.')
    this.state = restartState(fullRestart)
    this.error = ''
    this.notify()
    try {
      const result = (await this.request('app.restart', { fullRestart, pause: false, reason })) as RestartResult | undefined
      if (!restartSucceeded(result)) throw new Error(cleanMachineText(result?.message) || 'Flutter did not confirm the operation.')
      return fullRestart ? 'Hot restart complete' : 'Hot reload complete'
    } catch (error) {
      if (!this.done && (this.state as MachineState) !== 'stopping') this.error = cleanMachineText((error as Error).message)
      throw error
    } finally {
      if (!this.done && (this.state as MachineState) !== 'stopping') {
        this.state = 'running'
        this.progress = ''
        this.notify()
      }
    }
  }

  signal(signal: NodeJS.Signals | string): void {
    const child = this.child
    if (!child?.pid || child.exitCode != null || child.signalCode != null) return
    try {
      if (process.platform === 'win32') child.kill(signal as NodeJS.Signals)
      else process.kill(-child.pid, signal as NodeJS.Signals)
    } catch { /* already exited */ }
  }

  scheduleKill(): void {
    this.killTimer ??= setTimeout(() => this.signal('SIGKILL'), 5000)
  }

  abort(message = ''): void {
    if (this.done) return
    this.stopError = message
    this.state = 'stopping'
    this.signal('SIGTERM')
    this.scheduleKill()
    this.notify()
  }

  async stop(): Promise<void> {
    if (this.done || this.state === 'stopping') return this.closed
    this.state = 'stopping'
    this.progress = ''
    this.notify()
    if (!this.appId || !this.started) this.abort()
    else {
      try {
        const ok = await this.request('app.stop', {}, 8000)
        if (!this.done && ok !== true) this.abort('Flutter could not confirm stop.')
        else if (!this.done) this.scheduleKill()
      } catch (error) {
        if (!this.done) this.abort((error as Error).message)
      }
    }
    return this.closed
  }

  finish(error = ''): void {
    if (this.done) return
    this.done = true
    this.state = 'idle'
    this.progress = ''
    this.error = cleanMachineText(error)
    // Only keep the small bounded output history for a completed run.
    this.plan = null
    this.child = null
    void this.releaseArtifacts()
    clearTimeout(this.preTimer as NodeJS.Timeout)
    this.links = {}
    clearTimeout(this.killTimer as NodeJS.Timeout)
    clearTimeout(this.logTimer as NodeJS.Timeout)
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(this.error || 'Flutter session ended'))
    }
    this.pending.clear()
    this.notify()
    this.resolveClosed()
  }
}
