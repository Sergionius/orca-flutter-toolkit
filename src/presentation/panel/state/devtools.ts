import { atom, set } from 'orca'
import type { WidgetPickerSnapshot, WidgetTreeNode, WidgetTreeSnapshot } from '../../../contracts/devtools.ts'

export const widgetTree = atom<WidgetTreeSnapshot | null>(null)
export const widgetPicker = atom<WidgetPickerSnapshot | null>(null)
export const widgetParentIndex = atom(0)
export const widgetSelected = atom<string | null>(null)
export const widgetExpanded = atom<string[]>([])
export function resetDevToolsState(): void {
  set(widgetTree, null); set(widgetSelected, null); set(widgetExpanded, []); set(widgetPicker, null); set(widgetParentIndex, 0)
}
export function widgetGroupKeys(node: WidgetTreeNode, path: number[] = [], depth = 0): string[] {
  const children = node.children ?? []
  return children.length && depth < 2 ? [`w${path.join('.')}`, ...children.flatMap((child, i) => widgetGroupKeys(child, [...path, i], depth + 1))] : []
}
