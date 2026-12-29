import { Button, Collapsible, IconButton, Row, Select, Stack, Text } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'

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
  if (snapshot.status === 'error') {
    return <Stack gap="xs">
      <Text tone="danger">{snapshot.error ?? t('Widget selection failed.')}</Text>
      <Row gap="xs">
        <Button size="sm" onPress={onPick}>{t('Pick again')}</Button>
        <Button size="sm" variant="outline" onPress={onCancel}>{t('Cancel')}</Button>
      </Row>
    </Stack>
  }
  if (!widget) return null
  const candidates = [widget, ...widget.parents]
  const selected = candidates[selectedParent] ?? widget
  const source = selected.source
  return <Stack gap="xs">
    <Row justify="between" align="center">
      <Text weight="semibold" truncate>{displayText(selected.name, 80)}</Text>
      <IconButton size="sm" icon="close" label={t('Cancel')} onPress={onCancel} />
    </Row>
    <Text muted size="xs" truncate>{displayText(position(source, t('Source position unavailable')), 180)}</Text>
    {source || candidates.length > 1 ? <Collapsible title={t('Widget details and parents')} defaultOpen={false}>
      <Stack gap="xs">
        {candidates.length > 1 ? <Select label={t('Widget parent')} value={String(selectedParent)} options={candidates.map((candidate, index) => ({ value: String(index), label: displayText(`${candidate.name} · ${position(candidate.source, t('no source position'))}`, 180) }))} onChange={value => onParent(Number(value))} /> : null}
        <Text muted size="xs" truncate>{displayText(candidates.slice(selectedParent).map(item => item.name).reverse().join(' › '), 240)}</Text>
        {source ? <Button size="sm" variant="outline" icon="open-external" onPress={() => openFile(source.file)}>{t('Open source')}</Button> : null}
      </Stack>
    </Collapsible> : null}
  </Stack>
}
