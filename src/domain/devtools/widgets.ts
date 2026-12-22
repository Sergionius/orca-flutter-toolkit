export type WidgetTreeNode = {
  name: string
  state: string | null
  file: string | null
  line: number | null
  column: number | null
  inside?: boolean
  children: WidgetTreeNode[]
}
export const TREE_READY = 'ext.flutter.inspector.isWidgetTreeReady'
export const SUMMARY_TREE = 'ext.flutter.inspector.getRootWidgetSummaryTree'
export const DISPOSE_GROUP = 'ext.flutter.inspector.disposeGroup'
export const MAX_NODES = 1200

type AnyRecord = Record<string, unknown>
type AnyNode = Record<string, unknown>
const isTreeNode = (value: unknown): value is AnyNode => value !== null && typeof value === 'object' && !Array.isArray(value)

export function parseTreeJson(raw: unknown): AnyNode | null {
  let value = raw
  if (typeof value === 'string' && value.trim()) { try { value = JSON.parse(value) } catch { return null } }
  if (!isTreeNode(value)) return null
  const unwrapped = value.result
  if (typeof unwrapped === 'string') return parseTreeJson(unwrapped)
  if (isTreeNode(unwrapped) && !value.children && !value.description) return unwrapped
  return value
}

const sourcePath = (file: string): string | null => {
  if (!/^file:\/\//i.test(file)) return file
  try {
    const url = new URL(file)
    return decodeURIComponent(url.pathname)
  } catch { return null }
}

export type WidgetSource = { file: string; line: number | null; column: number | null }
export function sourceOf(location: unknown): WidgetSource | null {
  if (!location || typeof location !== 'object' || typeof (location as AnyRecord).file !== 'string') return null
  const record = location as AnyRecord
  const file = sourcePath(record.file as string)
  if (!file || file.includes('\0')) return null
  return {
    file: file.slice(0, 400),
    line: typeof record.line === 'number' && Number.isInteger(record.line) && record.line > 0 ? record.line : null,
    column: typeof record.column === 'number' && Number.isInteger(record.column) && record.column > 0 ? record.column : null
  }
}

export function widgetName(node: unknown): string {
  if (!node || typeof node !== 'object') return 'Widget'
  const record = node as AnyRecord
  const location = record.creationLocation as AnyRecord | undefined
  const fromLocation = location && typeof location.name === 'string' ? location.name : ''
  const description = typeof record.description === 'string' && record.description ? record.description : ''
  const type = typeof record.type === 'string' && record.type ? record.type : typeof record.widgetRuntimeType === 'string' && record.widgetRuntimeType ? record.widgetRuntimeType : ''
  return (fromLocation || description || type || 'Widget').slice(0, 80)
}

export type NormalizedTree = { root: WidgetTreeNode | null; truncated: boolean; nodes: number }
export function normalizeTree(raw: unknown, maxNodes = MAX_NODES): NormalizedTree {
  const root = parseTreeJson(raw)
  if (!root) return { root: null, truncated: false, nodes: 0 }
  let budget = maxNodes
  let truncated = false
  const walk = (node: unknown): WidgetTreeNode | null => {
    if (budget <= 0) { truncated = true; return null }
    if (!node || typeof node !== 'object') return null
    budget--
    const record = node as AnyRecord
    const children: WidgetTreeNode[] = []
    if (Array.isArray(record.children)) for (const child of record.children) {
      const kept = walk(child)
      if (kept) children.push(kept)
      if (truncated && budget <= 0) break
    }
    const source = sourceOf(record.creationLocation)
    return { name: widgetName(node), state: typeof record.stateType === 'string' && record.stateType ? record.stateType.slice(0, 80) : null, file: source?.file ?? null, line: source?.line ?? null, column: source?.column ?? null, children }
  }
  return { root: walk(root), truncated, nodes: maxNodes - budget }
}
