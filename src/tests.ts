// @ts-nocheck
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// `flutter test --machine` as a tree: files, groups and tests with their results, plus the LCOV file a
// coverage run writes. Discovery happens while the tests load (the reporter streams suites and groups), so
// the tree of the previous run stays visible until the next one replaces it.

const skipDirs = new Set(['.dart_tool', 'build', '.symlinks', 'node_modules'])

/** Test files under test/ and integration_test/, relative, sorted; integration tests last. */
export function findTestFiles(root) {
  const found = []
  const visit = (dir, depth) => {
    let entries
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
  return found.sort((a, b) => (a.startsWith('integration_test/') - b.startsWith('integration_test/')) || a.localeCompare(b))
}


const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The arguments of one test run. `files` limit the run to files, `name` to tests whose full name contains
 * it (a group or a single test), `failed` to the named tests. Coverage goes to a file inside the package.
 */
export function testPlan({ files = null, name = null, failed = null, coverage = false, device = null, sdk = 'flutter' } = {}) {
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

/** The tree of a run, filled from reporter events. Pure so the tests feed it recorded output. */
export function createTestModel() {
  const suites = new Map()
  const groups = new Map()
  const tests = new Map()
  const logs = []
  let done = null
  let started = 0
  const fileOf = (url) => {
    if (!url) return null
    try {
      return fileURLToPath(url)
    } catch {
      return null
    }
  }
  const handle = (event) => {
    if (!event || typeof event.type !== 'string') return
    switch (event.type) {
      case 'suite':
        suites.set(event.suite.id, { id: event.suite.id, path: event.suite.path, platform: event.suite.platform })
        break
      case 'group':
        groups.set(event.group.id, {
          id: event.group.id, suite: event.group.suiteID, parent: event.group.parentID, name: event.group.name ?? '',
          line: event.group.line, file: fileOf(event.group.url), count: event.group.testCount ?? 0
        })
        break
      case 'testStart': {
        const t = event.test
        tests.set(t.id, {
          id: t.id, name: t.name, suite: t.suiteID, group: t.groupIDs?.at(-1) ?? null, hidden: t.hidden === true || /^loading /.test(t.name),
          line: t.line, file: fileOf(t.url), skip: t.metadata?.skip === true ? (t.metadata.skipReason || true) : false,
          state: 'running', duration: null, error: null, stack: null, prints: []
        })
        if (!tests.get(t.id).hidden) started++
        break
      }
      case 'testDone': {
        const t = tests.get(event.testID)
        if (!t) break
        t.duration = event.time ?? t.duration
        t.state = event.skipped ? 'skipped' : event.result === 'success' ? 'passed' : event.result === 'error' ? 'error' : 'failed'
        break
      }
      case 'error': {
        const t = tests.get(event.testID)
        if (!t) break
        if (event.isFailure) { t.error = (t.error ? `${t.error}\n` : '') + String(event.error ?? ''); t.stack = t.stack ?? String(event.stackTrace ?? '') }
        else { t.error = (t.error ? `${t.error}\n` : '') + String(event.error ?? ''); t.stack = String(event.stackTrace ?? t.stack ?? '') }
        break
      }
      case 'print': {
        const t = tests.get(event.testID)
        if (t && t.prints.length < 200) t.prints.push({ kind: event.messageType ?? 'print', text: String(event.message ?? '').slice(0, 2000) })
        break
      }
      case 'done':
        done = { success: event.success === true, time: event.time ?? 0 }
        break
      default:
        break
    }
  }
  const fullName = (group) => {
    const names = []
    for (let g = group; g; g = groups.get(g.parent)) if (g.name) names.unshift(g.name)
    return names.join(' ')
  }
  // Files with nested groups and tests in reporter order (ids grow as the reporter announces them).
  const tree = (root) => {
    const relative = (path) => (root && path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)
    const order = (a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1))
    // The reporter wraps every file in one nameless root group: its tests belong to the file itself.
    const rootOf = (g) => (g && (g.name || g.parent != null) ? g.id : null)
    const files = []
    for (const suite of suites.values()) {
      const path = relative(suite.path)
      const testsOf = (parent) => [...tests.values()].filter((t) => t.suite === suite.id && !t.hidden && rootOf(groups.get(t.group)) === parent)
      const testNode = (t) => ({
        key: `t${t.id}`, kind: 'test', name: t.name, file: relative(t.file) ?? path, line: t.line,
        state: t.state, duration: t.duration, error: t.error, stack: t.stack, prints: t.prints, skip: t.skip
      })
      const groupNode = (g) => ({
        key: `g${g.id}`, kind: 'group', name: g.name, fullName: fullName(g), file: relative(g.file) ?? path, line: g.line,
        children: [...groups.values()].filter((x) => rootOf(groups.get(x.parent)) === g.id).map(groupNode).concat(testsOf(g.id).map(testNode)).sort(order)
      })
      const children = testsOf(null).map(testNode)
        .concat([...groups.values()].filter((g) => g.suite === suite.id && rootOf(groups.get(g.parent)) === null && g.name).map(groupNode))
        .sort(order)
      files.push({ key: `s${suite.id}`, kind: 'file', name: path, file: path, platform: suite.platform, children })
    }
    return files
  }
  const all = () => [...tests.values()].filter((t) => !t.hidden)
  return {
    handle,
    tree,
    logs,
    appendLog: (line) => { logs.push(line.slice(0, 400)); if (logs.length > 30) logs.shift() },
    done: () => done,
    started: () => started,
    failed: () => all().filter((t) => t.state === 'failed' || t.state === 'error').map((t) => t.name),
    summary: () => {
      const list = all()
      const count = (state) => list.filter((t) => t.state === state).length
      return { total: list.length, passed: count('passed'), failed: count('failed') + count('error'), skipped: count('skipped'), running: count('running'), time: done?.time ?? null }
    }
  }
}

/** Lines, hit lines and percentage per file of an LCOV report, relative paths as the file has them. */
export function parseLcov(text) {
  const files = []
  let current = null
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      current = { path: line.slice(3), lines: 0, hit: 0 }
      files.push(current)
    } else if (current && line.startsWith('LF:')) current.lines = Number(line.slice(3)) || 0
    else if (current && line.startsWith('LH:')) current.hit = Number(line.slice(3)) || 0
  }
  const lines = files.reduce((sum, f) => sum + f.lines, 0)
  const hit = files.reduce((sum, f) => sum + f.hit, 0)
  return { files: files.map((f) => ({ ...f, percent: f.lines ? Math.round((f.hit / f.lines) * 1000) / 10 : null })), lines, hit, percent: lines ? Math.round((hit / lines) * 1000) / 10 : null }
}

const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?|wss?):\/\/\S+/g, '[link]').trim()

/** One `flutter test` process: feeds the model, keeps the recent non-JSON output and reads the coverage file. */
export class TestRun {
  constructor(plan, { root, notify, start = spawn, preCommand = null, preCwd = null, env = {} }) {
    this.plan = plan
    this.root = root
    this.notify = notify
    this.spawn = start
    this.preCommand = preCommand
    this.preCwd = preCwd
    this.env = env
    this.model = createTestModel()
    this.state = 'running'
    this.coverage = null
    this.finished = new Promise((resolve) => { this.resolve = resolve })
  }

  start() {
    const { file, argv } = this.plan
    const cwd = this.root
    // A run that dies before writing coverage must not show the previous run's report.
    if (this.plan.coverage) { try { rmSync(join(this.root, this.plan.coverage), { force: true }) } catch { /* nothing to remove */ } }
    const options = { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }
    let proc
    try {
      proc = this.preCommand && !this.prepared
        ? this.spawn(this.preCommand, [], { ...options, cwd: this.preCwd ?? this.root, shell: true })
        : this.spawn(file, argv, { ...options, cwd, env: { ...process.env, ...this.env } })
    } catch (error) { this.finish('failed', error.message); return }
    this.child = proc
    for (const stream of [proc.stdout, proc.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (text) => {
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

  finish(state, message) {
    clearTimeout(this.timer)
    clearTimeout(this.killTimer)
    if (message) this.model.appendLog(message)
    if (this.plan.coverage && state !== 'cancelled') {
      try { this.coverage = parseLcov(readFileSync(join(this.root, this.plan.coverage), 'utf8')) } catch { this.coverage = null }
    }
    this.state = state
    this.child = null
    this.notify()
    this.resolve(this.snapshot())
  }

  snapshot() {
    const { file, argv, ...plan } = this.plan
    return {
      // The reporter prints real paths (macOS resolves /var through /private/var); strip them from the real root.
      state: this.state, files: this.model.tree(this.root ? realpathSync(this.root) : this.root), summary: this.model.summary(), coverage: this.coverage,
      logs: this.model.logs.slice(-30), scope: { ...plan.scope, failed: plan.scope.failed?.length ?? 0 },
      failed: this.model.failed()
    }
  }

  cancel() {
    const proc = this.child
    if (!proc || this.state !== 'running') return
    this.state = 'cancelling'
    const signal = (name) => {
      if (this.child !== proc || !proc.pid || proc.exitCode != null || proc.signalCode != null) return
      try {
        if (process.platform === 'win32') proc.kill(name)
        else process.kill(-proc.pid, name)
      } catch { /* the process may already be gone */ }
    }
    signal('SIGTERM')
    this.killTimer = setTimeout(() => signal('SIGKILL'), 5000)
    this.killTimer.unref()
    this.notify()
  }
}
