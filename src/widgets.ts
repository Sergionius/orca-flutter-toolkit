// @ts-nocheck
// Read-only widget summary tree over the VM service inspector extensions, as DevTools gets it
// (ext.flutter.inspector.*). Nothing is written to the app: no setSelection, no service writes.
// One throwaway connection and one throwaway object group per fetch, like the toggles in vm.ts.
import { fileURLToPath } from 'node:url'
import { createVmClient, extractValue } from './vm.ts'

export const TREE_READY = 'ext.flutter.inspector.isWidgetTreeReady'
export const SUMMARY_TREE = 'ext.flutter.inspector.getRootWidgetSummaryTree'
export const DISPOSE_GROUP = 'ext.flutter.inspector.disposeGroup'
export const FETCH_TIMEOUT = 20_000

// DevTools renders the whole tree; a panel can only show a bounded slice of it.
export const MAX_NODES = 1200

// The extension answers either a JSON-encoded string or an already parsed object, depending on the Flutter version.
// The VM service also wraps the framework answer once: {"result": {…tree}} (verified on a live app, Flutter 3.50).
const isTreeNode = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export function parseTreeJson(raw) {
  if (typeof raw === 'string' && raw.trim()) {
    try { raw = JSON.parse(raw) } catch { return null }
  }
  if (!isTreeNode(raw)) return null
  const unwrapped = raw.result
  if (typeof unwrapped === 'string') return parseTreeJson(unwrapped)
  if (isTreeNode(unwrapped) && !raw.children && !raw.description) return unwrapped
  return raw
}

const asBool = (value) => value === true || value === 'true'

// The inspector reports creation locations as file URIs (or absolute paths on some embedders).
// Anything else is refused: only a readable path may later reach editor.open, which checks the workspace.
export function sourceOf(location) {
  if (!location || typeof location !== 'object' || typeof location.file !== 'string') return null
  let file = location.file
  if (/^file:\/\//i.test(file)) {
    try { file = fileURLToPath(file) } catch { return null }
  }
  if (!file || file.includes('\0')) return null
  return {
    file: file.slice(0, 400),
    line: Number.isInteger(location.line) && location.line > 0 ? location.line : null,
    column: Number.isInteger(location.column) && location.column > 0 ? location.column : null
  }
}

// Field names differ across Flutter versions: the creation location name or the rendered description
// ("MainApp") name the node; type is the internal class ("_ElementDiagnosticableTreeNode") and only
// serves as a last resort. StateType tells a StatefulWidget from its state class.
export function widgetName(node) {
  if (!node || typeof node !== 'object') return 'Widget'
  const location = node.creationLocation
  const fromLocation = location && typeof location === 'object' && typeof location.name === 'string' ? location.name : ''
  const description = typeof node.description === 'string' && node.description ? node.description : ''
  const type = typeof node.type === 'string' && node.type ? node.type
    : typeof node.widgetRuntimeType === 'string' && node.widgetRuntimeType ? node.widgetRuntimeType : ''
  return (fromLocation || description || type || 'Widget').slice(0, 80)
}

// Depth-first into a flat-safe shape with a node budget. When the budget runs out the collected prefix
// is kept and `truncated` says so: a big production tree is still useful from its top.
export function normalizeTree(raw, maxNodes = MAX_NODES) {
  const root = parseTreeJson(raw)
  if (!root) return { root: null, truncated: false, nodes: 0 }
  let budget = maxNodes
  let truncated = false
  const walk = (node) => {
    if (budget <= 0) {
      truncated = true
      return null
    }
    if (!node || typeof node !== 'object') return null
    budget--
    const children = []
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        const kept = walk(child)
        if (kept) children.push(kept)
        if (truncated && budget <= 0) break
      }
    }
    const source = sourceOf(node.creationLocation)
    const state = node.stateType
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
async function inspectorIsolate(client) {
  const vm = await client.call('getVM')
  for (const { id } of vm.isolates ?? []) {
    const isolate = await client.call('getIsolate', { isolateId: id })
    if (isolate.extensionRPCs?.includes(SUMMARY_TREE)) return id
  }
  throw new Error(`${SUMMARY_TREE} is not available in this app (is it running in debug or profile mode?)`)
}

const timed = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, fail) => setTimeout(() => fail(new Error(`${what}: timed out`)), ms).unref?.())
  ])

// Fetch the summary tree and dispose the object group in the app even when parsing fails.
export async function fetchWidgetTree(uri, { maxNodes = MAX_NODES, timeout = FETCH_TIMEOUT, connect = createVmClient } = {}) {
  const client = await connect(uri)
  let isolate = null
  const groupName = `oft-${Math.random().toString(36).slice(2, 10)}`
  try {
    isolate = await timed(inspectorIsolate(client), timeout, 'VM service')
    const ready = await timed(client.call(TREE_READY, { isolateId: isolate, objectGroup: groupName }), timeout, TREE_READY)
    // The framework wraps extension answers in {"result": …}; booleans may also arrive as "true" strings.
    if (!asBool(ready?.result ?? ready?.enabled ?? ready)) throw new Error('The widget tree is not ready yet. Wait for the first frame and try again.')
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
