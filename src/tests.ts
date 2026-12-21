import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, rmSync, type Dirent } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// `flutter test --machine` as a tree: files, groups and tests with their results, plus the LCOV file a
// coverage run writes. Discovery happens while the tests load (the reporter streams suites and groups), so
// the tree of the previous run stays visible until the next one replaces it.

type AnyRecord = Record<string, unknown>
type SpawnFn = typeof spawn
type NotifyFn = () => void

const skipDirs = new Set(['.dart_tool', 'build', '.symlinks', 'node_modules'])

/** Test files under test/ and integration_test/, relative, sorted; integration tests last. */
export function findTestFiles(root: string): string[] {
  const found: string[] = []
  const visit = (dir: string, depth: number): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(root ? join(root, dir) : dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || skipDirs.has(entry.name) || entry.isSymbolicLink()) continue
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (depth < 6) visit(rel, depth + 1)
      } else if (entry.name.endsWith('_test.dart')) found.push(rel)
    }
  }
  for (const dir of ['test', 'integration_test']) visit(dir, 0)
  return found.sort((a, b) => (Number(a.startsWith('integration_test/')) - Number(b.startsWith('integration_test/'))) || a.localeCompare(b))
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type TestPlanOptions = {
  files?: string[] | null
  name?: string | null
  failed?: string[] | null
  coverage?: boolean
  device?: string | null
  sdk?: string | { file: string; prefix: string[] }
}

export type TestScope = {
  name: string | null
  files: string[] | null
  failed: string[] | null
  coverage: boolean
  device: string | null
}

export type TestPlan = {
  file: string
  argv: string[]
  coverage: string | null
  scope: TestScope
}

/**
 * The arguments of one test run. `files` limit the run to files, `name` to tests whose full name contains
 * it (a group or a single test), `failed` to the named tests. Coverage goes to a file inside the package.
 */
export function testPlan({ files = null, name = null, failed = null, coverage = false, device = null, sdk = 'flutter' }: TestPlanOptions = {}): TestPlan {
  if (files && (!Array.isArray(files) || files.some((f) => typeof f !== 'string' || f.startsWith('/') || f.split('/').includes('..')))) {
    throw new Error('Invalid test file list')
  }
  if (device && !files?.some((f) => f.startsWith('integration_test/'))) throw new Error('A device is only used for integration_test files')
  if (name && (typeof name !== 'string' || /[\r\n\0]/.test(name))) throw new Error('Invalid test name')
  const coveragePath = '.dart_tool/flutter_toolkit/coverage.lcov'
  const { file, prefix } = typeof sdk === 'string' ? { file: sdk === 'fvm flutter' ? 'fvm' : sdk, prefix: sdk === 'fvm flutter' ? ['flutter'] : [] } : sdk
  const argv = [...prefix, 'test', '--machine']
  if (coverage) argv.push('--coverage', `--coverage-path=${coveragePath}`)
  if (failed?.length) argv.push('--name', failed.map(escapeRegex).join('|'))
  else if (name) argv.push('--plain-name', name)
  if (files?.length) argv.push(...files)
  if (device) argv.push('-d', device)
  return { file, argv, coverage: coverage ? coveragePath : null, scope: { name, files: files ? [...files] : null, failed: failed ? [...failed] : null, coverage, device: device ?? null } }
}

export type TestEntry = {
  id: number
  name: string
  suite: number
  group: number | null
  hidden: boolean
  line: number | null
  file: string | null
  skip: boolean | string
  state: string
  duration: number | null
  error: string | null
  stack: string | null
  prints: Array<{ kind: string; text: string }>
}

type SuiteEntry = { id: number; path: unknown; platform: unknown }
type GroupEntry = { id: number; suite: number; parent: number | null; name: string; line: unknown; file: string | null; count: number }

export type TreeTestNode = {
  key: string
  kind: 'test'
  name: string
  file: string | null
  line: number | null
  state: string
  duration: number | null
  error: string | null
  stack: string | null
  prints: Array<{ kind: string; text: string }>
  skip: boolean | string
}

export type TreeGroupNode = {
  key: string
  kind: 'group'
  name: string
  fullName: string
  file: string | null
  line: unknown
  children: Array<TreeGroupNode | TreeTestNode>
}

export type TreeFileNode = {
  key: string
  kind: 'file'
  name: string | null
  file: string | null
  platform: unknown
  children: Array<TreeGroupNode | TreeTestNode>
}

type KeyedNode = TreeGroupNode | TreeTestNode

export type TestSummary = { total: number; passed: number; failed: number; skipped: number; running: number; time: number | null }

export type TestModel = {
  handle: (event: unknown) => void
  tree: (root: string | null) => TreeFileNode[]
  logs: string[]
  appendLog: (line: string) => void
  done: () => { success: boolean; time: number } | null
  started: () => number
  failed: () => string[]
  summary: () => TestSummary
}

/** The tree of a run, filled from reporter events. Pure so the tests feed it recorded output. */
export function createTestModel(): TestModel {
  const suites = new Map<number, SuiteEntry>()
  const groups = new Map<number, GroupEntry>()
  const tests = new Map<number, TestEntry>()
  const logs: string[] = []
  let done: { success: boolean; time: number } | null = null
  let started = 0
  const fileOf = (url: unknown): string | null => {
    if (!url) return null
    try {
      return fileURLToPath(url as string)
    } catch {
      return null
    }
  }
  const handle = (event: unknown): void => {
    if (!event || typeof event !== 'object' || typeof (event as AnyRecord).type !== 'string') return
    const e = event as AnyRecord
    switch (e.type) {
      case 'suite': {
        const suite = e.suite as AnyRecord
        suites.set(suite.id as number, { id: suite.id as number, path: suite.path, platform: suite.platform })
        break
      }
      case 'group': {
        const group = e.group as AnyRecord
        groups.set(group.id as number, {
          id: group.id as number, suite: group.suiteID as number, parent: (group.parentID as number | null) ?? null, name: (group.name as string | undefined) ?? '',
          line: group.line, file: fileOf(group.url), count: (group.testCount as number | undefined) ?? 0
        })
        break
      }
      case 'testStart': {
        const t = e.test as AnyRecord
        const metadata = t.metadata as AnyRecord | undefined
        tests.set(t.id as number, {
          id: t.id as number, name: t.name as string, suite: t.suiteID as number, group: Array.isArray(t.groupIDs) ? (t.groupIDs as number[]).at(-1) ?? null : null,
          hidden: t.hidden === true || /^loading /.test(t.name as string),
          line: (t.line as number | null) ?? null, file: fileOf(t.url), skip: metadata?.skip === true ? ((metadata.skipReason as string) || true) : false,
          state: 'running', duration: null, error: null, stack: null, prints: []
        })
        const created = tests.get(t.id as number)
        if (created && !created.hidden) started++
        break
      }
      case 'testDone': {
        const t = tests.get(e.testID as number)
        if (!t) break
        const time = e.time
        t.duration = typeof time === 'number' ? time : t.duration
        t.state = e.skipped ? 'skipped' : e.result === 'success' ? 'passed' : e.result === 'error' ? 'error' : 'failed'
        break
      }
      case 'error': {
        const t = tests.get(e.testID as number)
        if (!t) break
        if (e.isFailure) { t.error = (t.error ? `${t.error}\n` : '') + String(e.error ?? ''); t.stack = t.stack ?? String(e.stackTrace ?? '') }
        else { t.error = (t.error ? `${t.error}\n` : '') + String(e.error ?? ''); t.stack = String(e.stackTrace ?? t.stack ?? '') }
        break
      }
      case 'print': {
        const t = tests.get(e.testID as number)
        if (t && t.prints.length < 200) t.prints.push({ kind: (e.messageType as string | undefined) ?? 'print', text: String(e.message ?? '').slice(0, 2000) })
        break
      }
      case 'done':
        done = { success: e.success === true, time: typeof e.time === 'number' ? e.time : 0 }
        break
      default:
        break
    }
  }
  const fullName = (group: GroupEntry): string => {
    const names: string[] = []
    for (let g: GroupEntry | undefined = group; g; g = groups.get(g.parent as number)) if (g.name) names.unshift(g.name)
    return names.join(' ')
  }
  // Files with nested groups and tests in reporter order (ids grow as the reporter announces them).
  const tree = (root: string | null): TreeFileNode[] => {
    const relative = (path: unknown): string | null => (root && typeof path === 'string' && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : (path as string | null))
    const order = (a: KeyedNode, b: KeyedNode): number => Number(a.key.slice(1)) - Number(b.key.slice(1))
    // The reporter wraps every file in one nameless root group: its tests belong to the file itself.
    const rootOf = (g: GroupEntry | undefined): number | null => (g && (g.name || g.parent != null) ? g.id : null)
    const files: TreeFileNode[] = []
    for (const suite of suites.values()) {
      const path = relative(suite.path)
      const testsOf = (parent: number | null): TestEntry[] => [...tests.values()].filter((t) => t.suite === suite.id && !t.hidden && rootOf(groups.get(t.group as number)) === parent)
      const testNode = (t: TestEntry): TreeTestNode => ({
        key: `t${t.id}`, kind: 'test', name: t.name, file: relative(t.file) ?? path, line: t.line,
        state: t.state, duration: t.duration, error: t.error, stack: t.stack, prints: t.prints, skip: t.skip
      })
      const groupNode = (g: GroupEntry): TreeGroupNode => ({
        key: `g${g.id}`, kind: 'group', name: g.name, fullName: fullName(g), file: relative(g.file) ?? path, line: g.line,
        children: ([...groups.values()].filter((x) => rootOf(groups.get(x.parent as number)) === g.id).map((x): KeyedNode => groupNode(x))
          .concat(testsOf(g.id).map((t): KeyedNode => testNode(t)))).sort(order)
      })
      const children: Array<TreeGroupNode | TreeTestNode> = testsOf(null).map((t): KeyedNode => testNode(t))
        .concat([...groups.values()].filter((g) => g.suite === suite.id && rootOf(groups.get(g.parent as number)) === null && g.name).map((g): KeyedNode => groupNode(g)))
        .sort(order)
      files.push({ key: `s${suite.id}`, kind: 'file', name: path, file: path, platform: suite.platform, children })
    }
    return files
  }
  const all = (): TestEntry[] => [...tests.values()].filter((t) => !t.hidden)
  return {
    handle,
    tree,
    logs,
    appendLog: (line: string) => { logs.push(line.slice(0, 400)); if (logs.length > 30) logs.shift() },
    done: () => done,
    started: () => started,
    failed: () => all().filter((t) => t.state === 'failed' || t.state === 'error').map((t) => t.name),
    summary: (): TestSummary => {
      const list = all()
      const count = (state: string) => list.filter((t) => t.state === state).length
      return { total: list.length, passed: count('passed'), failed: count('failed') + count('error'), skipped: count('skipped'), running: count('running'), time: done?.time ?? null }
    }
  }
}

export type LcovFile = { path: string; lines: number; hit: number; percent: number | null }

export type LcovResult = {
  files: LcovFile[]
  lines: number
  hit: number
  percent: number | null
}

/** Lines, hit lines and percentage per file of an LCOV report, relative paths as the file has them. */
export function parseLcov(text: unknown): LcovResult {
  const files: LcovFile[] = []
  let current: LcovFile | null = null
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      current = { path: line.slice(3), lines: 0, hit: 0, percent: null }
      files.push(current)
    } else if (current && line.startsWith('LF:')) current.lines = Number(line.slice(3)) || 0
    else if (current && line.startsWith('LH:')) current.hit = Number(line.slice(3)) || 0
  }
  const lines = files.reduce((sum, f) => sum + f.lines, 0)
  const hit = files.reduce((sum, f) => sum + f.hit, 0)
  return { files: files.map((f) => ({ ...f, percent: f.lines ? Math.round((f.hit / f.lines) * 1000) / 10 : null })), lines, hit, percent: lines ? Math.round((hit / lines) * 1000) / 10 : null }
}

const strip = (text: unknown): string => String(text).replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?|wss?):\/\/\S+/g, '[link]').trim()

export type TestRunState = 'running' | 'passed' | 'failed' | 'cancelled' | 'cancelling'

export type TestRunOptions = {
  root: string
  notify: NotifyFn
  start?: SpawnFn
  preCommand?: string | null
  preCwd?: string | null
  env?: Record<string, string>
}

export type TestSnapshot = {
  state: TestRunState
  files: TreeFileNode[]
  summary: TestSummary
  coverage: LcovResult | null
  logs: string[]
  scope: { name: string | null; files: string[] | null; coverage: boolean; device: string | null; failed: number }
  failed: string[]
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
    if (this.plan.coverage) { try { rmSync(join(this.root, this.plan.coverage), { force: true }) } catch { /* nothing to remove */ } }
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
      try { this.coverage = parseLcov(readFileSync(join(this.root, this.plan.coverage), 'utf8')) } catch { this.coverage = null }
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
