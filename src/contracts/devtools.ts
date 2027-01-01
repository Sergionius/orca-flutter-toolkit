export type WidgetTreeNode = {
  name: string
  state: string | null
  file: string | null
  line: number | null
  column: number | null
  inside?: boolean
  children: WidgetTreeNode[]
}

export type WidgetTreeSnapshot = {
  workspaceId: string | null
  truncated: boolean
  nodes: number
  root: WidgetTreeNode | null
}

export type WidgetSourcePosition = {
  file: string
  line: number | null
  column: number | null
}

export type WidgetParentCandidate = {
  name: string
  source: WidgetSourcePosition | null
}

export type SelectedWidget = {
  name: string
  source: WidgetSourcePosition | null
  parents: WidgetParentCandidate[]
  visualId?: string
  size?: { width: number; height: number }
}

export type WidgetPickerStatus = 'idle' | 'connecting' | 'waiting' | 'loading' | 'selected' | 'error'

export type WidgetPickerContext = {
  workspaceId: string
  packageName: string | null
  runId: string
}

export type WidgetPickerSnapshot = {
  status: WidgetPickerStatus
  context: WidgetPickerContext | null
  generation: number
  widget: SelectedWidget | null
  error: string | null
}
