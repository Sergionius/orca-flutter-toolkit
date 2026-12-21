// Read-only widget summary tree over the VM service inspector extensions, as DevTools gets it
// (ext.flutter.inspector.*). Nothing is written to the app: no setSelection, no service writes.
// One throwaway connection and one throwaway object group per fetch, like the toggles in vm.ts.
import { fileURLToPath } from 'node:url'
import { createVmClient, extractValue, type VmClient } from './vm.ts'

export const TREE_READY = 'ext.flutter.inspector.isWidgetTreeReady'
export const SUMMARY_TREE = 'ext.flutter.inspector.getRootWidgetSummaryTree'
export const DISPOSE_GROUP = 'ext.flutter.inspector.disposeGroup'
export const FETCH_TIMEOUT = 20_000

// DevTools renders the whole tree; a panel can only show a bounded slice of it.
export const MAX_NODES = 1200

type AnyRecord = Record<string, unknown>
type AnyNode = Record<string, unknown>

// The extension answers either a JSON-encoded string or an already parsed object, depending on the Flutter version.
// The VM service also wraps the framework answer once: {"result": {…tree}} (verified on a live app, Flutter 3.50).
const isTreeNode = (value: unknown): value is AnyNode =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export function parseTreeJson(raw: unknown): AnyNode | null {
  let value = raw
  if (typeof value === 'string' && value.trim()) {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!isTreeNode(value)) return null
  const unwrapped = value.result
  if (typeof unwrapped === 'string') return parseTreeJson(unwrapped)
  if (isTreeNode(unwrapped) && !value.children && !value.description) return unwrapped
  return value
}

const asBool = (value: unknown): boolean => value === true || value === 'true'

export type WidgetSource = { file: string; line: number | null; column: number | null }

// The inspector reports creation locations as file URIs (or absolute paths on some embedders).
// Anything else is refused: only a readable path may later reach editor.open, which checks the workspace.
export function sourceOf(location: unknown): WidgetSource | null {
  if (!location || typeof location !== 'object' || typeof (location as AnyRecord).file !== 'string') return null
  const record = location as AnyRecord
  let file: string = record.file as string
  if (/^file:\/\//i.test(file)) {
    try { file = fileURLToPath(file) } catch { return null }
  }
  if (!file || file.includes('\0')) return null
  const line = record.line
  const column = record.column
  return {
    file: file.slice(0, 400),
    line: typeof line === 'number' && Number.isInteger(line) && line > 0 ? line : null,
    column: typeof column === 'number' && Number.isInteger(column) && column > 0 ? column : null
  }
}

// Field names differ across Flutter versions: the creation location name or the rendered description
// ("MainApp") name the node; type is the internal class ("_ElementDiagnosticableTreeNode") and only
// serves as a last resort. StateType tells a StatefulWidget from its state class.
export function widgetName(node: unknown): string {
  if (!node || typeof node !== 'object') return 'Widget'
  const record = node as AnyRecord
  const location = record.creationLocation as AnyRecord | undefined
  const fromLocation =
    location && typeof location === 'object' && typeof location.name === 'string' ? location.name : ''
  const description = typeof record.description === 'string' && record.description ? record.description : ''
  const type =
    typeof record.type === 'string' && record.type
      ? record.type
      : typeof record.widgetRuntimeType === 'string' && record.widgetRuntimeType
        ? record.widgetRuntimeType
        : ''
  return (fromLocation || description || type || 'Widget').slice(0, 80)
}

export type WidgetTreeNode = {
  name: string
  state: string | null
  file: string | null
  line: number | null
  column: number | null
  inside?: boolean
  children: WidgetTreeNode[]
}

export type NormalizedTree = { root: WidgetTreeNode | null; truncated: boolean; nodes: number }

// Depth-first into a flat-safe shape with a node budget. When the budget runs out the collected prefix
// is kept and `truncated` says so: a big production tree is still useful from its top.
export function normalizeTree(raw: unknown, maxNodes = MAX_NODES): NormalizedTree {
  const root = parseTreeJson(raw)
  if (!root) return { root: null, truncated: false, nodes: 0 }
  let budget = maxNodes
  let truncated = false
  const walk = (node: unknown): WidgetTreeNode | null => {
    if (budget <= 0) {
      truncated = true
      return null
    }
    if (!node || typeof node !== 'object') return null
    budget--
    const record = node as AnyRecord
    const children: WidgetTreeNode[] = []
    if (Array.isArray(record.children)) {
      for (const child of record.children) {
        const kept = walk(child)
        if (kept) children.push(kept)
        if (truncated && budget <= 0) break
      }
    }
    const source = sourceOf(record.creationLocation)
    const state = record.stateType
    return {
      name: widgetName(node),
      state: typeof state === 'string' && state ? state.slice(0, 80) : null,
      file: source?.file ?? null,
      line: source?.line ?? null,
      column: source?.column ?? null,
      children
    }
  }
  const tree = walk(root)
  return { root: tree, truncated, nodes: maxNodes - budget }
}

// The isolate that registered the inspector extensions (the UI isolate of a Flutter app).
async function inspectorIsolate(client: VmClient): Promise<string> {
  const vm = (await client.call('getVM')) as { isolates?: Array<{ id: string }> } | undefined
  for (const { id } of vm?.isolates ?? []) {
    const isolate = (await client.call('getIsolate', { isolateId: id })) as { extensionRPCs?: string[] } | undefined
    if (isolate?.extensionRPCs?.includes(SUMMARY_TREE)) return id
  }
  throw new Error(`${SUMMARY_TREE} is not available in this app (is it running in debug or profile mode?)`)
}

const timed = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`${what}: timed out`)), ms).unref?.())
  ])

export type FetchTreeOptions = {
  maxNodes?: number
  timeout?: number
  connect?: (uri: string) => Promise<VmClient>
}

export type WidgetTree = { groupName: string; truncated: boolean; nodes: number; root: WidgetTreeNode | null }

// Fetch the summary tree and dispose the object group in the app even when parsing fails.
export async function fetchWidgetTree(
  uri: string,
  { maxNodes = MAX_NODES, timeout = FETCH_TIMEOUT, connect = createVmClient }: FetchTreeOptions = {}
): Promise<WidgetTree> {
  const client = await connect(uri)
  let isolate: string | null = null
  const groupName = `oft-${Math.random().toString(36).slice(2, 10)}`
  try {
    isolate = await timed(inspectorIsolate(client), timeout, 'VM service')
    const ready = (await timed(
      client.call(TREE_READY, { isolateId: isolate, objectGroup: groupName }),
      timeout,
      TREE_READY
    )) as Record<string, unknown> | undefined
    // The framework wraps extension answers in {"result": …}; booleans may also arrive as "true" strings.
    const readyLike = ready ?? ({} as Record<string, unknown>)
    if (!asBool(readyLike.result ?? readyLike.enabled ?? ready)) {
      throw new Error('The widget tree is not ready yet. Wait for the first frame and try again.')
    }
    const raw = await timed(client.call(SUMMARY_TREE, { isolateId: isolate, objectGroup: groupName }), timeout, SUMMARY_TREE)
    const tree = normalizeTree(raw, maxNodes)
    if (!tree.root && !tree.truncated) throw new Error('The widget tree is empty. Run the app in debug or profile mode.')
    return { groupName, ...tree }
  } finally {
    if (isolate) {
      try { await timed(client.call(DISPOSE_GROUP, { isolateId: isolate, objectGroup: groupName }), 5000, DISPOSE_GROUP) } catch { /* best effort */ }
    }
    client.close()
  }
}

// extractValue from vm.ts is re-exported for tests of the ready flag alone.
export { extractValue }
