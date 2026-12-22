import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { killTree } from '../devtools/dtd.ts'
import { MAX_STREAM_LINES, redactLine, logStreamPlan, type DeviceLike, type NativeLogPlan } from '../../domain/devices/logs.ts'
import type { LogStreamSnapshot } from '../../contracts/session.ts'

export type { LogStreamSnapshot } from '../../contracts/session.ts'
export { MAX_STREAM_LINES, logStreamPlan } from '../../domain/devices/logs.ts'
export type LogStreamPlan = NativeLogPlan

type SpawnFn = typeof nodeSpawn
type KillFn = (pid: number | undefined) => void
export type LogStreamState = 'starting' | 'running' | 'stopping' | 'stopped'

export class NativeLogStream {
  plan: LogStreamPlan
  spawn: SpawnFn
  notify: () => void
  kill: KillFn
  addPid?: (pid: number | undefined) => void | Promise<void>
  removePid?: (pid: number | undefined) => void | Promise<void>
  maxLines: number
  state: LogStreamState = 'starting'
  lines: string[] = []
  dropped = 0
  child: ChildProcessWithoutNullStreams | null = null
  error?: string
  notifyTimer: NodeJS.Timeout | null = null
  killTimer: NodeJS.Timeout | null = null

  constructor(plan: LogStreamPlan, options: { spawn?: SpawnFn; notify?: () => void; maxLines?: number; kill?: KillFn; addPid?: (pid: number | undefined) => void | Promise<void>; removePid?: (pid: number | undefined) => void | Promise<void> } = {}) {
    this.plan = plan
    this.spawn = options.spawn ?? nodeSpawn
    this.notify = options.notify ?? (() => {})
    this.kill = options.kill ?? (killTree as KillFn)
    this.addPid = options.addPid
    this.removePid = options.removePid
    this.maxLines = options.maxLines ?? MAX_STREAM_LINES
  }

  start(): void {
    let child: ChildProcessWithoutNullStreams
    try { child = this.spawn(this.plan.file, this.plan.args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams }
    catch (error) { this.state = 'stopped'; this.error = String((error as Error).message ?? error); return }
    this.child = child
    void this.addPid?.(child.pid)
    child.once('error', () => { if (this.child === child) this.finish() })
    child.once('exit', () => { if (this.child === child) this.finish() })
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line: string) => {
      if (this.child !== child) return
      const text = redactLine(line)
      if (!text) return
      this.lines.push(text)
      if (this.lines.length > this.maxLines) { this.lines.shift(); this.dropped++ }
      if (!this.notifyTimer) this.notifyTimer = setTimeout(() => { this.notifyTimer = null; this.notify() }, 300)
    })
    this.state = 'running'
  }

  stop(): void {
    const child = this.child
    if (!child || this.state !== 'running') return
    this.state = 'stopping'
    const pid = child.pid
    this.kill(pid)
    this.killTimer = setTimeout(() => { try { if (process.platform === 'win32') child.kill('SIGKILL'); else if (pid != null) process.kill(-pid, 'SIGKILL') } catch {} }, 5000)
    this.killTimer.unref?.()
  }

  finish(): void {
    if (this.killTimer) clearTimeout(this.killTimer)
    if (this.notifyTimer) clearTimeout(this.notifyTimer)
    this.killTimer = null
    this.notifyTimer = null
    const pid = this.child?.pid
    this.child = null
    void Promise.resolve(this.removePid?.(pid)).catch(() => {})
    if (this.lines.length === 0 && this.state !== 'stopping' && !this.error) this.error = 'The log stream ended immediately. Is the emulator still connected?'
    this.state = 'stopped'
    this.notify()
  }

  snapshot(): LogStreamSnapshot { return { state: this.state, source: this.plan.source, lines: [...this.lines], dropped: this.dropped, error: this.error ?? '' } }
}

export function createLogStreamAdapter(options: { spawn?: SpawnFn; kill?: KillFn; addPid?: (pid: number | undefined) => void | Promise<void>; removePid?: (pid: number | undefined) => void | Promise<void> } = {}) {
  return { create: (plan: NativeLogPlan, notify: () => void) => new NativeLogStream(plan, { ...options, notify }) }
}
export type { DeviceLike }
