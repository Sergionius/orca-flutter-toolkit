import { Tree, type TreeItem } from 'orca'
import type { TestNode } from '../../../contracts/testing.ts'

export type Tally = { total: number; passed: number; failed: number; skipped: number; running: number }
export function tally(node: TestNode): Tally {
  const count: Tally = { total: 0, passed: 0, failed: 0, skipped: 0, running: 0 }
  const visit = (item: TestNode) => { if (item.kind === 'test') { count.total++; if (item.state === 'passed') count.passed++; else if (item.state === 'failed' || item.state === 'error') count.failed++; else if (item.state === 'skipped') count.skipped++; else count.running++ } for (const child of item.children ?? []) visit(child) }
  visit(node); return count
}
export const findTestNode = (nodes: TestNode[], key: string | null): TestNode | null => { for (const node of nodes) { if (node.key === key) return node; const nested = findTestNode(node.children ?? [], key); if (nested) return nested } return null }
export const groupKeys = (nodes: TestNode[]): string[] => nodes.flatMap((node) => (node.children?.length ? [node.key, ...groupKeys(node.children)] : []))
export function testTreeItems(nodes: TestNode[], t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string, prefix = ''): TreeItem[] {
  return nodes.map((node) => { const name = node.name ?? ''; const label = node.kind === 'test' && prefix && name.startsWith(`${prefix} `) ? name.slice(prefix.length + 1) : name
    if (node.kind === 'test') { const state = node.state === 'failed' || node.state === 'error' ? 'failed' : node.state ?? 'running'; return { key: node.key, label, icon: state === 'passed' ? 'check' : state === 'failed' ? 'error' : state === 'skipped' ? 'next' : 'activity', description: [state, node.duration != null ? `${node.duration} ms` : null].filter(Boolean).join(' · ') } }
    const count = tally(node); return { key: node.key, label, icon: node.kind === 'file' ? 'file' : 'branch', description: `${count.passed}/${count.total}${count.running ? ` · ${t('{count} running', { count: count.running })}` : ''}`, children: testTreeItems(node.children ?? [], t, node.fullName ?? `${prefix} ${name}`.trim()) }
  })
}
export function TestTree({ nodes, t, selected, expanded, onSelect, onToggle, onAction }: { nodes: TestNode[]; t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; selected?: string; expanded: string[]; onSelect: (key: string) => void; onToggle: (item: { key: string; expanded: boolean }) => void; onAction: (key: string) => void }) {
  return <Tree label={t('Tests')} items={testTreeItems(nodes, t)} selected={selected} expanded={expanded.length ? expanded : groupKeys(nodes)} onSelect={(item) => onSelect(item.key)} onToggle={onToggle} onAction={(item) => onAction(item.key)} />
}
