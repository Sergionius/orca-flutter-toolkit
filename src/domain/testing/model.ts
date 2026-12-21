type TestNode = { key: string; kind: 'file' | 'group' | 'test'; name: string | null; fullName?: string; file: string | null; line?: unknown; state?: string; duration?: number | null; error?: string | null; stack?: string | null; prints?: { kind: string; text: string }[]; skip?: boolean | string; children?: TestNode[] }
type TestSummary = { total: number; passed: number; failed: number; skipped: number; running: number; time: number | null }

type AnyRecord = Record<string, unknown>
type Suite = { id: number; path: unknown; platform: unknown }
type Group = { id: number; suite: number; parent: number | null; name: string; line: unknown; file: string | null }
type Entry = { id: number; name: string; suite: number; group: number | null; hidden: boolean; line: number | null; file: string | null; skip: boolean | string; state: string; duration: number | null; error: string | null; stack: string | null; prints: Array<{ kind: string; text: string }> }

const fileOf = (url: unknown): string | null => {
  if (typeof url !== 'string') return null
  try { return new URL(url).pathname } catch { return null }
}

export type TestModel = {
  handle(event: unknown): void
  tree(root: string | null): TestNode[]
  logs: string[]
  appendLog(line: string): void
  done(): { success: boolean; time: number } | null
  failed(): string[]
  summary(): TestSummary
}

export function createTestModel(): TestModel {
  const suites = new Map<number, Suite>(), groups = new Map<number, Group>(), tests = new Map<number, Entry>(), logs: string[] = []
  let completed: { success: boolean; time: number } | null = null
  const handle = (event: unknown): void => {
    if (!event || typeof event !== 'object' || typeof (event as AnyRecord).type !== 'string') return
    const e = event as AnyRecord
    if (e.type === 'suite') { const s = e.suite as AnyRecord; suites.set(s.id as number, { id: s.id as number, path: s.path, platform: s.platform }); return }
    if (e.type === 'group') { const g = e.group as AnyRecord; groups.set(g.id as number, { id: g.id as number, suite: g.suiteID as number, parent: (g.parentID as number | null) ?? null, name: String(g.name ?? ''), line: g.line, file: fileOf(g.url) }); return }
    if (e.type === 'testStart') { const t = e.test as AnyRecord, metadata = t.metadata as AnyRecord | undefined; tests.set(t.id as number, { id: t.id as number, name: String(t.name), suite: t.suiteID as number, group: Array.isArray(t.groupIDs) ? (t.groupIDs as number[]).at(-1) ?? null : null, hidden: t.hidden === true || /^loading /.test(String(t.name)), line: (t.line as number | null) ?? null, file: fileOf(t.url), skip: metadata?.skip === true ? String(metadata.skipReason ?? '') || true : false, state: 'running', duration: null, error: null, stack: null, prints: [] }); return }
    if (e.type === 'testDone') { const t = tests.get(e.testID as number); if (!t) return; t.duration = typeof e.time === 'number' ? e.time : t.duration; t.state = e.skipped ? 'skipped' : e.result === 'success' ? 'passed' : e.result === 'error' ? 'error' : 'failed'; return }
    if (e.type === 'error') { const t = tests.get(e.testID as number); if (!t) return; t.error = (t.error ? `${t.error}\n` : '') + String(e.error ?? ''); t.stack = String(e.stackTrace ?? t.stack ?? ''); return }
    if (e.type === 'print') { const t = tests.get(e.testID as number); if (t && t.prints.length < 200) t.prints.push({ kind: String(e.messageType ?? 'print'), text: String(e.message ?? '').slice(0, 2000) }); return }
    if (e.type === 'done') completed = { success: e.success === true, time: typeof e.time === 'number' ? e.time : 0 }
  }
  const fullName = (group: Group): string => { const names: string[] = []; for (let g: Group | undefined = group; g; g = groups.get(g.parent as number)) if (g.name) names.unshift(g.name); return names.join(' ') }
  const tree = (root: string | null): TestNode[] => {
    const relative = (path: unknown): string | null => typeof path === 'string' ? (root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path) : null
    const rootOf = (g: Group | undefined): number | null => g && (g.name || g.parent != null) ? g.id : null
    const order = (a: TestNode, b: TestNode) => Number(a.key.slice(1)) - Number(b.key.slice(1))
    const result: TestNode[] = []
    for (const suite of suites.values()) {
      const path = relative(suite.path)
      const visible = (parent: number | null) => [...tests.values()].filter((t) => t.suite === suite.id && !t.hidden && rootOf(groups.get(t.group as number)) === parent)
      const testNode = (t: Entry): TestNode => ({ key: `t${t.id}`, kind: 'test', name: t.name, file: relative(t.file) ?? path, line: t.line, state: t.state, duration: t.duration, error: t.error, stack: t.stack, prints: t.prints, skip: t.skip })
      const groupNode = (g: Group): TestNode => ({ key: `g${g.id}`, kind: 'group', name: g.name, fullName: fullName(g), file: relative(g.file) ?? path, line: g.line, children: [...groups.values()].filter((x) => rootOf(groups.get(x.parent as number)) === g.id).map(groupNode).concat(visible(g.id).map(testNode)).sort(order) })
      result.push({ key: `s${suite.id}`, kind: 'file', name: path, file: path, children: visible(null).map(testNode).concat([...groups.values()].filter((g) => g.suite === suite.id && rootOf(groups.get(g.parent as number)) === null && g.name).map(groupNode)).sort(order), platform: suite.platform } as TestNode)
    }
    return result
  }
  const all = () => [...tests.values()].filter((t) => !t.hidden)
  return { handle, tree, logs, appendLog: (line) => { logs.push(line.slice(0, 400)); if (logs.length > 30) logs.shift() }, done: () => completed, failed: () => all().filter((t) => t.state === 'failed' || t.state === 'error').map((t) => t.name), summary: () => { const list = all(), count = (s: string) => list.filter((t) => t.state === s).length; return { total: list.length, passed: count('passed'), failed: count('failed') + count('error'), skipped: count('skipped'), running: count('running'), time: completed?.time ?? null } } }
}
