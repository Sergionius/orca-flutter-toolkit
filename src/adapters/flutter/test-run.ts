import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { TestRunState, TestSnapshot } from '../../contracts/testing.ts'
import type { TestPlan } from '../../domain/testing/plan.ts'
import type { TestPlanOptions } from '../../domain/testing/plan.ts'
import type { CoverageSnapshot } from '../../contracts/testing.ts'
import { createTestModel, type TestModel } from '../../domain/testing/model.ts'
import { clearCoverage, readCoverage } from '../node/test-files.ts'

type NotifyFn = () => void
type SpawnFn = typeof spawn
type LcovResult = CoverageSnapshot

const strip = (text: unknown): string => String(text).replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?|wss?):\/\/\S+/g, '[link]').trim()

export type TestRunOptions = {
  root: string
  notify: NotifyFn
  start?: SpawnFn
  preCommand?: string | null
  preCwd?: string | null
  env?: Record<string, string>
}

/** One `flutter test` process: feeds the model, keeps the recent non-JSON output and reads the coverage file. */
export class TestRun {
  plan: TestPlan
  root: string
  notify: NotifyFn
  spawn: SpawnFn
  preCommand: string | null
  preCwd: string | null
  env: Record<string, string>
  model: TestModel
  state: TestRunState
  coverage: LcovResult | null = null
  finished: Promise<TestSnapshot>
  resolve!: (snapshot: TestSnapshot) => void
  child: ChildProcessWithoutNullStreams | null = null
  timer: NodeJS.Timeout | null = null
  killTimer: NodeJS.Timeout | null = null
  prepared = false

  constructor(plan: TestPlan, { root, notify, start = spawn, preCommand = null, preCwd = null, env = {} }: TestRunOptions) {
    this.plan = plan
    this.root = root
    this.notify = notify
    this.spawn = start
    this.preCommand = preCommand
    this.preCwd = preCwd
    this.env = env
    this.model = createTestModel()
    this.state = 'running'
    this.finished = new Promise((resolve) => { this.resolve = resolve })
  }

  start(): void {
    const { file, argv } = this.plan
    const cwd = this.root
    // A run that dies before writing coverage must not show the previous run's report.
    if (this.plan.coverage) { try { clearCoverage(this.root, this.plan.coverage) } catch { /* nothing to remove */ } }
    const options: SpawnOptions = { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = (this.preCommand && !this.prepared
        ? this.spawn(this.preCommand, [], { ...options, cwd: this.preCwd ?? this.root, shell: true })
        : this.spawn(file, argv, { ...options, cwd, env: { ...process.env, ...this.env } })) as unknown as ChildProcessWithoutNullStreams
    } catch (error) { this.finish('failed', (error as Error).message); return }
    this.child = proc
    for (const stream of [proc.stdout, proc.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (text: string) => {
        if (this.child !== proc) return
        const line = strip(text)
        if (!line) return
        // The reporter writes one JSON object per line; daemon style arrays and plain text are output.
        if (line.startsWith('{') && line.includes('"type"')) {
          try { this.model.handle(JSON.parse(line)) } catch { /* not an event */ }
        } else if (!line.startsWith('[{')) this.model.appendLog(line)
        if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.notify() }, 350)
      })
    }
    proc.once('error', (error) => { if (proc === this.child) this.finish('failed', error.message) })
    proc.once('close', (code) => {
      if (proc !== this.child) return
      if (this.state === 'cancelling') return this.finish('cancelled')
      if (this.preCommand && !this.prepared) {
        if (code !== 0) return this.finish('failed', `Pre-launch task failed (exit ${code ?? 'signal'}).`)
        this.prepared = true
        return this.start()
      }
      const done = this.model.done()
      if (code !== 0 && !done) return this.finish('failed', `Tests failed to start (exit ${code ?? 'signal'}).`)
      this.finish(done?.success ? 'passed' : 'failed')
    })
    this.notify()
  }

  finish(state: Extract<TestRunState, 'passed' | 'failed' | 'cancelled'>, message?: string): void {
    clearTimeout(this.timer as NodeJS.Timeout)
    clearTimeout(this.killTimer as NodeJS.Timeout)
    if (message) this.model.appendLog(message)
    if (this.plan.coverage && state !== 'cancelled') {
      try { this.coverage = readCoverage(this.root, this.plan.coverage) } catch { this.coverage = null }
    }
    this.state = state
    this.child = null
    this.notify()
    this.resolve(this.snapshot())
  }

  snapshot(): TestSnapshot {
    const { file, argv, ...plan } = this.plan
    void file
    void argv
    return {
      // The reporter prints real paths (macOS resolves /var through /private/var); strip them from the real root.
      state: this.state, files: this.model.tree(this.root ? realpathSync(this.root) : this.root), summary: this.model.summary(), coverage: this.coverage,
      logs: this.model.logs.slice(-30), scope: { ...plan.scope, failed: plan.scope.failed?.length ?? 0 },
      failed: this.model.failed()
    }
  }

  cancel(): void {
    const proc = this.child
    if (!proc || this.state !== 'running') return
    this.state = 'cancelling'
    const signal = (name: NodeJS.Signals | string): void => {
      if (this.child !== proc || !proc.pid || proc.exitCode != null || proc.signalCode != null) return
      try {
        if (process.platform === 'win32') proc.kill(name as NodeJS.Signals)
        else process.kill(-proc.pid, name as NodeJS.Signals)
      } catch { /* the process may already be gone */ }
    }
    signal('SIGTERM')
    this.killTimer = setTimeout(() => signal('SIGKILL'), 5000)
    this.killTimer.unref()
    this.notify()
  }
}
