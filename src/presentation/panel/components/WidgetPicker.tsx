import { Button, Select, Stack, Text } from 'orca'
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
  return <Stack gap="xs">
    <Text weight="semibold">⌖ {t('Pick widget')}</Text>
    <Text muted size="xs">{status}</Text>
    {widget ? <>
      <Text weight="semibold" truncate>{selected?.name ?? widget.name}</Text>
      <Text muted size="xs" truncate>{position(selected?.source ?? null, t('Source position unavailable'))}</Text>
      {selected?.source ? <Button size="sm" variant="outline" icon="open-external" onPress={() => openFile(selected.source!.file)}>{t('Open source')}</Button> : null}
      {candidates.length > 1 ? <Select label={t('Widget parent')} value={String(Math.min(selectedParent, candidates.length - 1))} options={candidates.map((candidate, index) => ({ value: String(index), label: `${candidate.name} · ${position(candidate.source, t('no source position'))}` }))} onChange={(value) => onParent(Number(value))} /> : null}
      <Text muted size="xs" truncate>{candidates.slice(Math.min(selectedParent, candidates.length - 1)).map((candidate) => candidate.name).join(' › ')}</Text>
    </> : null}
    <Button size="sm" variant="outline" icon="search" disabled={snapshot.status === 'connecting' || snapshot.status === 'loading'} onPress={onPick}>{t('Pick again')}</Button>
    <Button size="sm" variant="outline" icon="close" onPress={onCancel}>{t('Cancel')}</Button>
  </Stack>
}
