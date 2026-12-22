import { Button, Collapsible, Stack, Text, Tree } from 'orca'
import { read, set } from 'orca'
import type { TreeItem } from 'orca'
import type { WidgetTreeNode, WidgetTreeSnapshot } from '../../../contracts/devtools.ts'
import { widgetExpanded, widgetSelected, widgetGroupKeys } from '../state/devtools.ts'

export function widgetTreeRows(node: WidgetTreeNode, path: number[] = []): TreeItem {
  const key = `w${path.join('.')}`
  const where = node.file ? `${node.file.split(/[\\/]/).pop()}${node.line ? `:${node.line}` : ''}` : ''
  return { key, label: node.name, description: [node.state, where].filter(Boolean).join(' · ') || undefined, icon: node.children?.length ? 'branch' : 'file', children: (node.children ?? []).map((child, i) => widgetTreeRows(child, [...path, i])) }
}

export function findWidgetNode(node: WidgetTreeNode | null, key: string, path: number[] = []): WidgetTreeNode | null {
  if (!node) return null
  if (`w${path.join('.')}` === key) return node
  for (const [i, child] of (node.children ?? []).entries()) {
    const found = findWidgetNode(child, key, [...path, i])
    if (found) return found
  }
  return null
}

export function WidgetTree({ t, tree, running, load, openFile }: {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  tree: WidgetTreeSnapshot | null
  running: boolean
  load: () => void
  openFile: (file: string) => void
}) {
  const details = tree?.root ? findWidgetNode(tree.root, read(widgetSelected) ?? '') : null
  const detailsFile = details?.file ?? null
  return <Collapsible title={t('Widget tree')}>
    <Text muted size="xs">{t('Read-only summary from the running app. Opening a node shows its source.')}</Text>
    <Button size="sm" variant="outline" disabled={!running} onPress={load}>{t('Load widget tree')}</Button>
    {tree?.root ? <Stack gap="none">
      <Text muted size="xs">{t('{count} nodes', { count: tree.nodes })}{tree.truncated ? ` · ${t('Truncated')}` : ''}</Text>
      <Tree label={t('Widget tree')} items={[widgetTreeRows(tree.root)]} selected={read(widgetSelected) ?? undefined} expanded={read(widgetExpanded).length ? read(widgetExpanded) : widgetGroupKeys(tree.root)}
        onSelect={(item) => set(widgetSelected, item.key)}
        onToggle={(item) => set(widgetExpanded, item.expanded ? [...read(widgetExpanded), item.key] : read(widgetExpanded).filter((key) => key !== item.key))}
        onAction={(item) => { const node = findWidgetNode(tree.root, item.key); if (node?.file) openFile(node.file) }} />
      {details ? <Stack gap="none">
        <Text weight="semibold" size="xs">{details.name}{details.state ? ` · ${details.state}` : ''}</Text>
        {detailsFile ? <Text muted size="xs">{detailsFile}{details.line ? `:${details.line}` : ''}</Text> : null}
        {detailsFile && details.inside ? <Button size="sm" variant="outline" icon="open-external" onPress={() => openFile(detailsFile)}>{t('Open source')}</Button> : null}
        {detailsFile && !details.inside ? <Text muted size="xs">{t('Source outside this workspace.')}</Text> : null}
      </Stack> : null}
    </Stack> : null}
  </Collapsible>
}
