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
