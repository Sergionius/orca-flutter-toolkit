// A user-started native log stream from the selected emulator. Unlike the on-demand snapshot this runs
// until the person stops it (or the device disconnects); the worker owns the subprocess either way.
// Device logs mix in other apps' data: redacted for display, bounded in memory, never sent to an agent.
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { killTree } from './dtd.ts'
import { redactLine, type DeviceLike } from './device-logs.ts'

export const MAX_STREAM_LINES = 500

export type LogStreamPlan = { file: string; args: string[]; source: string }

export function logStreamPlan(device: DeviceLike | null | undefined): LogStreamPlan {
  const id = device?.id
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(id) || device?.isEmulator !== true) throw new Error('Choose a connected emulator.')
  const platformType = typeof device?.platformType === 'string' ? device.platformType : ''
  if (platformType === 'android' && /^emulator-[0-9]+$/.test(id)) {
    return { file: 'adb', args: ['-s', id, 'logcat', '-T', '1', '-v', 'brief', '*:E'], source: 'Android device errors' }
  }
  if (platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)) {
    return { file: 'xcrun', args: ['simctl', 'spawn', id, 'log', 'stream', '--style', 'compact', '--predicate', 'process == "Runner" AND messageType == error'], source: 'iOS Simulator Runner errors' }
  }
  throw new Error('Native log streams require an Android emulator or iOS Simulator.')
}

type SpawnFn = typeof nodeSpawn
type NotifyFn = () => void
type KillFn = (pid: number | undefined) => void
export type LogStreamState = 'starting' | 'running' | 'stopping' | 'stopped'

export type LogStreamSnapshot = {
  state: LogStreamState
  source: string
  lines: string[]
  dropped: number
  error: string
}

// One child per stream; nothing is kept alive after stop or dispose. Lines are redacted and bounded.
// `kill` is injectable so tests never signal a real process group.
export class NativeLogStream {
  plan: LogStreamPlan
  spawn: SpawnFn
  notify: NotifyFn
  kill: KillFn
  maxLines: number
  state: LogStreamState
  lines: string[]
  dropped: number
  child: ChildProcessWithoutNullStreams | null
  error?: string
  notifyTimer: NodeJS.Timeout | null
  killTimer: NodeJS.Timeout | null

  constructor(
    plan: LogStreamPlan,
    { spawn = nodeSpawn, notify = () => {}, maxLines = MAX_STREAM_LINES, kill = killTree as KillFn }: {
      spawn?: SpawnFn
      notify?: NotifyFn
      maxLines?: number
      kill?: KillFn
    } = {}
  ) {
    this.plan = plan
    this.spawn = spawn
    this.notify = notify
    this.kill = kill
    this.maxLines = maxLines
    this.state = 'starting'
    this.lines = []
    this.dropped = 0
    this.child = null
    this.notifyTimer = null
    this.killTimer = null
  }

  start(): void {
    let child: ChildProcessWithoutNullStreams
    try {
      child = this.spawn(this.plan.file, this.plan.args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildProcessWithoutNullStreams
    } catch (error) {
      this.state = 'stopped'
      this.error = String((error as Error).message ?? error)
      return
    }
    this.child = child
    child.once('error', () => { if (this.child === child) this.finish() })
    child.once('exit', () => { if (this.child === child) this.finish() })
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line: string) => {
        if (this.child !== child) return
        const text = redactLine(line)
        if (!text) return
        this.lines.push(text)
        if (this.lines.length > this.maxLines) {
          this.lines.shift()
          this.dropped++
        }
        if (!this.notifyTimer) this.notifyTimer = setTimeout(() => { this.notifyTimer = null; this.notify() }, 300)
      })
    }
    this.state = 'running'
  }

  stop(): void {
    const child = this.child
    if (!child || this.state !== 'running') return
    this.state = 'stopping'
    const pid = child.pid
    this.kill(pid)
    this.killTimer = setTimeout(() => {
      try { if (process.platform === 'win32') child.kill('SIGKILL'); else if (pid != null) process.kill(-pid, 'SIGKILL') } catch { /* already gone */ }
    }, 5000)
    this.killTimer.unref?.()
  }

  finish(): void {
    clearTimeout(this.killTimer as NodeJS.Timeout)
    clearTimeout(this.notifyTimer as NodeJS.Timeout)
    this.notifyTimer = null
    this.child = null
    // A stream that dies on its own without a single line is a disconnected device, not a quiet app.
    if (this.lines.length === 0 && this.state !== 'stopping' && !this.error) {
      this.error = 'The log stream ended immediately. Is the emulator still connected?'
    }
    this.state = 'stopped'
    this.notify()
  }

  snapshot(): LogStreamSnapshot {
    return { state: this.state, source: this.plan.source, lines: [...this.lines], dropped: this.dropped, error: this.error ?? '' }
  }
}
