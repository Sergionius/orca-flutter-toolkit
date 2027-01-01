import { createVmClient, isolateFor, type VmClient, type VmEvent } from './vm.ts'
import { parseTreeJson, sourceOf, widgetName, type WidgetSource } from './widgets.ts'
import type { SelectedWidget, WidgetParentCandidate, WidgetSourcePosition } from '../../contracts/devtools.ts'

export const INSPECTOR_SHOW = 'ext.flutter.inspector.show'
export const SELECTED_SUMMARY = 'ext.flutter.inspector.getSelectedSummaryWidget'
export const SELECTED_WIDGET = 'ext.flutter.inspector.getSelectedWidget'
export const PARENT_CHAIN = 'ext.flutter.inspector.getParentChain'
export const DISPOSE_GROUP = 'ext.flutter.inspector.disposeGroup'

export const MAX_PARENT_DEPTH = 32
export const MAX_PARENT_CANDIDATES = 32
export const MAX_RESULT_BYTES = 16_000
// Bounds every Inspector RPC of one selection read through VmCallOptions.timeout, so an
// unavailable or wedged extension cannot leave the picker mode waiting forever.
export const SELECTION_TIMEOUT = 10_000
// Bounds the rebind search after Hot Restart; recovery ends the mode instead of retrying forever.
export const ISOLATE_REFRESH_TIMEOUT = 3_000

type AnyRecord = Record<string, unknown>
type InspectorNode = AnyRecord & { valueId?: string }
type InternalSelection = {
  node: InspectorNode
  valueId: string | null
  parents: InspectorNode[]
}

const isRecord = (value: unknown): value is AnyRecord => value !== null && typeof value === 'object' && !Array.isArray(value)

const unwrap = (raw: unknown): unknown => {
  if (typeof raw === 'string') {
    try { return unwrap(JSON.parse(raw)) } catch { return null }
  }
  if (isRecord(raw) && 'result' in raw && !raw.creationLocation && !raw.description && !raw.type) return unwrap(raw.result)
  return parseTreeJson(raw) ?? raw
}

const source = (node: unknown): WidgetSource | null => isRecord(node) ? sourceOf(node.creationLocation) : null
// Only the serialized widget object identity may name an object in getParentChain; diagnostics-node
// identifiers (objectId/id) carry different semantics and are never substituted for it.
const valueIdOf = (node: unknown): string | null => {
  const value = isRecord(node) ? node.valueId : undefined
  return typeof value === 'string' && value && value.length <= 300 ? value : null
}
// Protocol errors may echo request parameters; a VM service uri or its token never reaches the panel.
const toSafeError = (error: unknown): Error => {
  const message = error instanceof Error && error.message ? error.message : 'Widget selection read failed.'
  return new Error(message.replace(/\b(?:https?|wss?):\/\/\S+/gi, '[redacted]').slice(0, 300))
}

const asNode = (value: unknown): InspectorNode | null => isRecord(value) ? value as InspectorNode : null

function findNodeWithSource(value: unknown, depth = 0): InspectorNode | null {
  if (depth > 8 || !isRecord(value)) return null
  if (source(value)) return value as InspectorNode
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) {
      for (const item of child) {
        const found = findNodeWithSource(item, depth + 1)
        if (found) return found
      }
    } else {
      const found = findNodeWithSource(child, depth + 1)
      if (found) return found
    }
  }
  return null
}

const toSafeSource = (value: WidgetSource | null): WidgetSourcePosition | null => value ? {
  file: value.file.slice(0, 400),
  line: value.line,
  column: value.column
} : null

const candidateOf = (node: InspectorNode): WidgetParentCandidate => ({
  name: widgetName(node),
  source: toSafeSource(source(node))
})

// Fallback wrappers that may hold a parent chain; the diagnostic path step's own `node` field is
// handled before this list.
const CHAIN_KEYS = ['parents', 'parentChain', 'children', 'elements', 'result', 'value', 'element', 'parent']

const isChainNode = (value: unknown): value is InspectorNode =>
  isRecord(value) && Boolean(value.creationLocation || value.description || value.type || value.widgetRuntimeType || value.valueId)

export function normalizeParentChain(raw: unknown, selectedIds?: ReadonlySet<string>): WidgetParentCandidate[] {
  const value = unwrap(raw)
  const found: Array<{ node: InspectorNode; wrapped: boolean }> = []
  const visit = (item: unknown, depth: number) => {
    if (depth > MAX_PARENT_DEPTH) return
    if (Array.isArray(item)) {
      for (const child of item) visit(child, depth + 1)
      return
    }
    if (!isRecord(item)) return
    // A Flutter 3.50.1 _getParentChain step: the step's diagnostic node lives in `node`, while its
    // `children` are that step's own subwidgets (siblings of the selection) — never parents.
    const inner = asNode(item.node)
    if (inner && isChainNode(inner)) {
      found.push({ node: inner, wrapped: true })
      return
    }
    if ('node' in item) return
    if (isChainNode(item)) {
      found.push({ node: item, wrapped: false })
      return
    }
    for (const key of CHAIN_KEYS) visit(item[key], depth + 1)
  }
  if (isRecord(value)) {
    for (const key of CHAIN_KEYS) visit(value[key], 0)
    if (!found.length) visit(value, 0)
  } else visit(value, 0)

  // Flutter returns the path from the root to the selected widget, while the card and the exported
  // annotation consume parents nearest-first. Legacy flat lists already arrive in that order and
  // keep their document order.
  const nodes = found.map((entry) => entry.node)
  const ordered = found.length > 0 && found.every((entry) => entry.wrapped) ? nodes.reverse() : nodes
  // Only the serialized widget object identity merges repeats — equal class names or equal creation
  // locations never merge different nested widgets, and the selected widget is not its own parent.
  const unique: WidgetParentCandidate[] = []
  const seen = new Set<string>()
  for (const node of ordered) {
    const id = valueIdOf(node)
    if (id !== null) {
      if (seen.has(id) || selectedIds?.has(id)) continue
      seen.add(id)
    }
    unique.push(candidateOf(node))
  }
  // The cap keeps the entries nearest to the selected widget: nearest-first order means the head.
  return unique.slice(0, MAX_PARENT_CANDIDATES)
}

export function normalizeSelectedWidget(summary: unknown, detail?: unknown, parents?: unknown): SelectedWidget | null {
  const summaryNode = asNode(unwrap(summary))
  const detailNode = asNode(unwrap(detail))
  const preferred = source(summaryNode) ? summaryNode : source(detailNode) ? detailNode : findNodeWithSource(detailNode) ?? findNodeWithSource(summaryNode) ?? detailNode ?? summaryNode
  if (!preferred) return null
  // The chain is queried by the selected object's valueId; that identity never reappears among the
  // widget's own parents (summary and detailed ids are both excluded to match the RPC fallback).
  const selectedIds = new Set<string>()
  for (const node of [summaryNode, detailNode]) {
    const id = valueIdOf(node)
    if (id) selectedIds.add(id)
  }
  const normalizedParents = normalizeParentChain(parents, selectedIds)
  const result: SelectedWidget = {
    name: widgetName(preferred),
    source: toSafeSource(source(preferred) ?? source(summaryNode) ?? source(detailNode)),
    parents: normalizedParents
  }
  return JSON.stringify(result).length <= MAX_RESULT_BYTES ? result : {
    ...result,
    name: result.name.slice(0, 80),
    parents: result.parents.slice(0, 8).map((item) => ({ ...item, name: item.name.slice(0, 80) }))
  }
}

export function navigationSource(eventData: unknown): WidgetSourcePosition | null {
  if (!isRecord(eventData)) return null
  const candidates = [eventData, eventData.data, eventData.position, eventData.location]
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue
    // Flutter posts navigate with fileUri (sourceOf normalizes the uri and the coordinates).
    const file = candidate.fileUri ?? candidate.uri ?? candidate.file ?? candidate.path
    const position = sourceOf({ file, line: candidate.line, column: candidate.column })
    if (position) return toSafeSource(position)
  }
  return null
}

export type WidgetPickerOptions = {
  connect?: (uri: string) => Promise<VmClient>
  visual?: { enabled(): Promise<boolean>; save(image: Uint8Array): Promise<string> }
  onSelected?: (widget: SelectedWidget) => void | Promise<void>
  onError?: (error: Error) => void
  timeout?: number
}

export class WidgetPickerAdapter {
  private client: VmClient | null = null
  private isolate: string | null = null
  private unlisten: Array<() => void> = []
  private generation = 0
  // Monotonic epoch of the current mode run: every cancel bumps it, so a start that was awaiting
  // the connection can detect that it has been superseded and must not touch the app anymore.
  private epoch = 0
  private active = false
  private lastRequestAt = 0
  private rebind = 0
  private rebinding: Promise<void> | null = null
  private navigation: WidgetSourcePosition | null = null
  private navigationGeneration = 0
  private ownsInspector = false
  private readonly connect: (uri: string) => Promise<VmClient>
  private readonly timeout: number
  private readonly onSelected?: (widget: SelectedWidget) => void | Promise<void>
  private readonly onError?: (error: Error) => void

  private readonly visual?: WidgetPickerOptions['visual']
  constructor(options: WidgetPickerOptions = {}) {
    this.visual = options.visual
    this.connect = options.connect ?? createVmClient
    this.onSelected = options.onSelected
    this.onError = options.onError
    this.timeout = options.timeout ?? SELECTION_TIMEOUT
  }

  async start(uri: string): Promise<void> {
    await this.cancel(false)
    const epoch = this.epoch
    const client = await this.connect(uri)
    // A cancel or a newer start during the connection attempt must not let this finished async
    // operation enable anything: the surplus client is closed immediately instead.
    if (epoch !== this.epoch) { client.close(); return }
    this.client = client
    if (client.onClose) this.unlisten.push(client.onClose(() => {
      // Explicit close, a successful selection or a user cancel already ended the mode: no
      // connection error is shown for the picker's own normal shutdown.
      if (!this.active) return
      this.onError?.(new Error('VM service connection closed. Try selecting again.'))
      // An unexpected break still releases what the mode owns: the app may be alive, so the
      // Toolkit-enabled Inspector is switched off best-effort before the client is closed.
      void this.cancel(true)
    }))
    try {
      const isolate = await isolateFor(client, INSPECTOR_SHOW)
      if (epoch !== this.epoch) { await this.cancel(false); return }
      const vmIsolate = await client.call('getIsolate', { isolateId: isolate }) as AnyRecord | undefined
      if (epoch !== this.epoch) { await this.cancel(false); return }
      const extensions = Array.isArray(vmIsolate?.extensionRPCs) ? vmIsolate.extensionRPCs : []
      if (!extensions.includes(INSPECTOR_SHOW) || !extensions.includes(SELECTED_SUMMARY) || !extensions.includes(SELECTED_WIDGET)) {
        throw new Error('Flutter Inspector widget selection is not available in this app.')
      }
      this.isolate = isolate
      const current = await client.call(INSPECTOR_SHOW, { isolateId: isolate })
      if (epoch !== this.epoch) { await this.cancel(false); return }
      const currentData = isRecord(current) && isRecord(current.data) ? current.data : current
      this.ownsInspector = !(isRecord(currentData) && (currentData.enabled === true || currentData.enabled === 'true'))
      this.active = true
      // Subscribe before enabling selection: the first Inspect event may be emitted immediately.
      this.unlisten.push(await client.listen('Debug', (event) => this.handleEvent(event)))
      this.unlisten.push(await client.listen('ToolEvent', (event) => this.handleEvent(event), { optional: true }))
      this.unlisten.push(await client.listen('Isolate', (event) => {
        if (event.eventKind !== 'IsolateStart') return
        const pending = this.refreshIsolate()
        this.rebinding = pending
        void pending.finally(() => { if (this.rebinding === pending) this.rebinding = null })
      }, { optional: true }))
      if (this.ownsInspector) await client.call(INSPECTOR_SHOW, { isolateId: isolate, enabled: true })
      // A cancel landed while the Inspector was being enabled: undo the enable so no finished
      // async start leaves an active selection mode behind.
      if (epoch !== this.epoch) { await this.cancel(true); return }
    } catch (error) {
      // Check ownership before cleanup: cancel itself advances the epoch.
      if (epoch !== this.epoch) return
      await this.cancel(false)
      throw toSafeError(error)
    }
  }

  async cancel(disable = true): Promise<void> {
    this.epoch++
    this.rebind++
    this.rebinding = null
    this.active = false
    this.generation++
    for (const stop of this.unlisten.splice(0)) stop()
    const client = this.client
    const isolate = this.isolate
    this.client = null
    this.isolate = null
    this.navigation = null
    this.navigationGeneration = 0
    // A cancelled or completed mode forgets the previous tap completely, so the first event of a
    // restarted mode is neither throttled nor compared against an older payload.
    this.lastRequestAt = 0
    const shouldDisable = disable && this.ownsInspector
    this.ownsInspector = false
    if (client && shouldDisable && isolate) {
      try { await client.call(INSPECTOR_SHOW, { isolateId: isolate, enabled: false }) } catch { /* best effort */ }
    }
    client?.close()
  }

  private async refreshIsolate(): Promise<void> {
    const client = this.client
    if (!client || !this.active) return
    const attempt = ++this.rebind
    const current = () => this.active && attempt === this.rebind && client === this.client
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const isolate = await Promise.race([
        isolateFor(client, INSPECTOR_SHOW),
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error('VM isolate refresh timed out')), ISOLATE_REFRESH_TIMEOUT)
        })
      ])
      if (!current()) return
      // The rebound isolate must provide the same Inspector extensions the mode started with.
      const vmIsolate = await client.call('getIsolate', { isolateId: isolate }, { timeout: this.timeout }) as AnyRecord | undefined
      const extensions = Array.isArray(vmIsolate?.extensionRPCs) ? vmIsolate.extensionRPCs : []
      if (!extensions.includes(INSPECTOR_SHOW) || !extensions.includes(SELECTED_SUMMARY) || !extensions.includes(SELECTED_WIDGET)) {
        throw new Error('Flutter Inspector widget selection is not available in this app.')
      }
      if (!current() || isolate === this.isolate) return
      // A read already in flight belongs to the old isolate, even if its RPC succeeds later.
      this.generation++
      this.lastRequestAt = 0
      this.navigation = null
      this.navigationGeneration = 0
      this.isolate = isolate
      if (this.ownsInspector) await client.call(INSPECTOR_SHOW, { isolateId: isolate, enabled: true }, { timeout: this.timeout })
    } catch {
      if (!current()) return
      this.onError?.(new Error('Flutter Inspector isolate is unavailable after restart. Try selecting again.'))
      await this.cancel(true)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private handleEvent(event: VmEvent): void {
    if (!this.active || event.eventData === undefined || (this.isolate && !eventMatchesIsolate(event.eventData, this.isolate))) return
    if (event.streamId === 'ToolEvent' && event.eventKind === 'navigate') {
      const record = event.eventData as AnyRecord
      if (!hasFlutterInspectorSource(record)) return
      this.navigation = navigationSource(record)
      // The navigation attaches to whatever read this tap maps to: a freshly started one, or the
      // in-flight read of the same tap when this event lands inside the merge window.
      this.requestSelection()
      this.navigationGeneration = this.generation
      return
    }
    if (event.streamId === 'Debug' && event.eventKind === 'Inspect') {
      if (Date.now() - this.lastRequestAt >= 75) this.navigation = null
      this.requestSelection()
    }
  }

  private requestSelection(): void {
    // Only the 75ms window merges the Inspect and navigate events of one tap; a later independent
    // tap is always read, even when it emits the identical payload.
    const now = Date.now()
    if (now - this.lastRequestAt < 75) return
    this.lastRequestAt = now
    const generation = ++this.generation
    void this.readSelection(generation)
  }

  private async readSelection(generation: number): Promise<void> {
    const client = this.client
    const isolate = this.isolate
    if (!client || !isolate || !this.active) return
    const groups = [this.group(), this.group(), this.group()]
    let summary: unknown
    let detail: unknown
    let parents: unknown
    let selectedSuccessfully = false
    try {
      summary = await client.call(SELECTED_SUMMARY, { isolateId: isolate, objectGroup: groups[0] }, { timeout: this.timeout })
      if (!this.isCurrent(generation)) return
      const summaryNode = asNode(unwrap(summary))
      // The detailed node is an optional extra: getSelectedWidget takes only the isolate and the
      // object group, because an independent read has no previousSelectionId to pass. Its failure
      // must not discard an already usable summary node.
      try { detail = await client.call(SELECTED_WIDGET, { isolateId: isolate, objectGroup: groups[1] }, { timeout: this.timeout }) } catch { detail = null }
      if (!this.isCurrent(generation)) return
      // Parents are queried by the selected object's valueId of the primary node: the summary one
      // when usable, otherwise the detailed selected node. An absent extension is harmless.
      const objectId = valueIdOf(summaryNode) ?? valueIdOf(asNode(unwrap(detail)))
      if (objectId) {
        try { parents = await client.call(PARENT_CHAIN, { isolateId: isolate, arg: objectId, objectGroup: groups[2] }, { timeout: this.timeout }) } catch { parents = null }
      }
      // The old reply can arrive while getIsolate is still deciding whether this is a restart
      // or just a background isolate starting. Publish only after that decision.
      while (this.rebinding && this.isCurrent(generation)) await this.rebinding
      if (!this.isCurrent(generation)) return
      const selected = normalizeSelectedWidget(summary, detail, parents)
      // An empty answer is the expected "nothing selected yet"; it keeps the mode waiting.
      if (!selected) return
      // Navigate coordinates of this same tap are the only fallback for a node without its own
      // creationLocation; navigation of an older tap or mode run never attaches here.
      if (!selected.source && this.navigation && this.navigationGeneration === generation) selected.source = this.navigation
      if (this.visual && objectId && await this.visual.enabled().catch(() => false)) {
        try {
          const layout = unwrap(await client.call('ext.flutter.inspector.getLayoutExplorerNode', {
            isolateId: isolate, id: objectId, subtreeDepth: '0', groupName: groups[2]
          }, { timeout: 1500 }))
          const size = isRecord(layout) && isRecord(layout.size) ? layout.size : null
          const width = Number(size?.width), height = Number(size?.height)
          if (width > 0 && height > 0 && Number.isFinite(width + height)) selected.size = { width, height }
        } catch { /* geometry is optional */ }
        if (!this.isCurrent(generation)) return
        try {
          const image = await client.call('ext.flutter.inspector.screenshot', {
            isolateId: isolate, id: objectId, width: '1200', height: '1200', maxPixelRatio: '2', margin: '4', debugPaint: 'true'
          }, { timeout: 3000 })
          if (this.isCurrent(generation) && isRecord(image) && typeof image.result === 'string' && image.result.length <= 8_000_000) {
            selected.visualId = await this.visual.save(Buffer.from(image.result, 'base64'))
          }
        } catch { /* keep the original text-only feedback */ }
        if (!this.isCurrent(generation)) return
      }
      if (this.onSelected) await this.onSelected(selected)
      selectedSuccessfully = true
    } catch (error) {
      // A rejecting read is a real protocol problem, not a missing selection: report it once
      // instead of silently leaving the mode waiting on a broken extension. It never invents a
      // source position, and stale errors after a newer tap or cancel are dropped.
      if (this.isCurrent(generation)) this.onError?.(toSafeError(error))
    } finally {
      for (const group of groups) {
        try { await client.call(DISPOSE_GROUP, { isolateId: isolate, objectGroup: group }, { timeout: this.timeout }) } catch { /* best effort */ }
      }
      if (selectedSuccessfully && this.isCurrent(generation)) await this.cancel(true)
    }
  }

  private isCurrent(generation: number): boolean {
    return this.active && generation === this.generation && !!this.client && !!this.isolate
  }

  private group(): string { return `oft-picker-${Math.random().toString(36).slice(2, 12)}` }
}

const eventMatchesIsolate = (value: unknown, isolate: string): boolean => {
  if (!isRecord(value)) return true
  for (const key of ['isolateId', 'isolate']) {
    const candidate = value[key]
    if (typeof candidate === 'string') return candidate === isolate
    if (isRecord(candidate) && typeof candidate.id === 'string') return candidate.id === isolate
  }
  return true
}

const hasFlutterInspectorSource = (value: AnyRecord): boolean => {
  const strings = [value.source, isRecord(value.data) ? value.data.source : undefined]
  return strings.some((item) => item === 'flutter.inspector')
}
