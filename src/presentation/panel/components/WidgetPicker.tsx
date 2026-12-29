import { Box, Button, Select, Stack, Text } from 'orca'
import type { WidgetPickerSnapshot, WidgetParentCandidate } from '../../../contracts/devtools.ts'

export type WidgetPickerProps = {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  snapshot: WidgetPickerSnapshot | null
  onPick: () => void
  onCancel: () => void
  selectedParent: number
  onParent: (index: number) => void
  openFile: (file: string) => void
}

function position(candidate: { file: string; line: number | null; column: number | null } | null, missing: string): string {
  if (!candidate) return missing
  return `${candidate.file}${candidate.line == null ? '' : `:${candidate.line}`}${candidate.column == null ? '' : `:${candidate.column}`}`
}

function displayText(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value
}

export function WidgetPicker({ t, snapshot, selectedParent, onPick, onCancel, onParent, openFile }: WidgetPickerProps) {
  if (!snapshot || snapshot.status === 'idle') return null
  const widget = snapshot.widget
  const parents: WidgetParentCandidate[] = widget?.parents ?? []
  const current = widget ? { name: widget.name, source: widget.source } : null
  const candidates = current ? [current, ...parents] : parents
  const selected = candidates[Math.min(selectedParent, Math.max(0, candidates.length - 1))] ?? current
  const status = snapshot.status === 'connecting' ? t('Connecting to Flutter Inspector…')
    : snapshot.status === 'waiting' ? t('Tap a widget in the running app.')
      : snapshot.status === 'loading' ? t('Reading selected widget…')
        : snapshot.status === 'error' ? snapshot.error ?? t('Widget selection failed.')
          : widget ? t('Widget selected') : t('Pick widget')
  const selectedIndex = Math.min(selectedParent, Math.max(0, candidates.length - 1))
  const selectedSource = selected?.source ?? null
  const sourceLabel = displayText(position(selectedSource, t('Source position unavailable')), 180)
  // The path reads from the root element down to the currently viewed candidate.
  const parentPath = displayText(candidates.slice(selectedIndex).map((candidate) => displayText(candidate.name, 64)).reverse().join(' › '), 240)
  return <Box maxWidth="100%"><Stack gap="xs">
    <Text weight="semibold" truncate>⌖ {t('Pick widget')}</Text>
    <Text muted size="xs" truncate>{status}</Text>
    {widget ? <>
      <Text weight="semibold" truncate>{displayText(selected?.name ?? widget.name, 120)}</Text>
      <Text muted size="xs" truncate>{sourceLabel}</Text>
      {selectedSource ? <Button size="sm" variant="outline" icon="open-external" onPress={() => openFile(selectedSource.file)}>{t('Open source')}</Button> : null}
      {candidates.length > 1 ? <Select label={t('Widget parent')} value={String(selectedIndex)} options={candidates.map((candidate, index) => ({ value: String(index), label: displayText(`${candidate.name} · ${position(candidate.source, t('no source position'))}`, 180) }))} onChange={(value) => onParent(Number(value))} /> : null}
      <Text muted size="xs" truncate>{parentPath}</Text>
    </> : null}
    <Button size="sm" variant="outline" icon="search" disabled={snapshot.status === 'connecting' || snapshot.status === 'loading'} onPress={onPick}>{t('Pick again')}</Button>
    <Button size="sm" variant="outline" icon="close" onPress={onCancel}>{t('Cancel')}</Button>
  </Stack></Box>
}
