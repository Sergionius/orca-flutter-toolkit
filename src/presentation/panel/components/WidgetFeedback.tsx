import { Button, CodeView, Row, Select, Stack, Text, Textarea } from 'orca'
import { read } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackSnapshot, WidgetFeedbackIntent } from '../../../contracts/widget-feedback.ts'
import { formatWidgetFeedbackMarkdown } from '../../../domain/devtools/widget-feedback.ts'
import { widgetFeedbackMessage } from '../state/widget-feedback.ts'

type Actions = { intent(value: WidgetFeedbackIntent): void; comment(value: string): void; add(): void; edit(id: string): void; remove(id: string): void; clear(): void; copy(): Promise<void> }
export function WidgetFeedback({ t, picker, selectedParent, feedback, actions }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; picker: WidgetPickerSnapshot | null; selectedParent: number; feedback: WidgetFeedbackSnapshot | null; actions: Actions }) {
  if (!feedback || !picker?.widget) return null
  const widget = picker.widget; const candidates = [{ name: widget.name, source: widget.source }, ...widget.parents]
  const selected = candidates[Math.min(selectedParent, candidates.length - 1)] ?? candidates[0]
  const preview = formatWidgetFeedbackMarkdown(feedback.annotations)
  const messages: Record<string, string> = {
    'Select a widget before adding an annotation.': t('Select a widget before adding an annotation.'),
    'Enter a comment before adding an annotation.': t('Enter a comment before adding an annotation.'),
    'The annotation limit has been reached.': t('The annotation limit has been reached.'),
    'Clear annotations? Press again to confirm.': t('Clear annotations? Press again to confirm.'),
    'Add at least one annotation before copying.': t('Add at least one annotation before copying.'),
    'Feedback copied.': t('Feedback copied.')
  }
  return <Stack gap="xs">
    <Text weight="semibold">{t('Widget feedback')}</Text>
    <Select label={t('Feedback type')} value={feedback.draft.intent} options={[{ value: 'change', label: t('Change') }, { value: 'question', label: t('Question') }]} onChange={(value) => actions.intent(value as WidgetFeedbackIntent)} />
    <Text muted size="xs">{t('For')}: {selected?.name ?? widget.name}</Text>
    <Textarea label={t('Comment')} rows={4} value={feedback.draft.comment} placeholder={t('Describe the change or ask a question')} onChange={actions.comment} />
    <Row gap="xs" wrap><Button size="sm" variant="outline" icon="add" disabled={!feedback.draft.comment.trim()} onPress={actions.add}>{t('Add annotation')}</Button><Text muted size="xs">{t('{count} annotations', { count: feedback.annotations.length })}</Text></Row>
    {read(widgetFeedbackMessage) ? <Text tone="warning" size="xs">{messages[read(widgetFeedbackMessage)!] ?? read(widgetFeedbackMessage)}</Text> : null}
    {feedback.annotations.map((item, index) => <Stack key={item.id} gap="none"><Text weight="semibold" size="xs">{index + 1}. {item.widgetName} · {t(item.intent === 'change' ? 'Change' : 'Question')}</Text><Text size="xs" truncate>{item.comment}</Text><Row gap="xs"><Button size="sm" variant="outline" onPress={() => actions.edit(item.id)}>{t('Edit')}</Button><Button size="sm" variant="outline" onPress={() => actions.remove(item.id)}>{t('Delete')}</Button></Row></Stack>)}
    {feedback.annotations.length ? <><Text weight="semibold" size="xs">{t('Markdown preview')}</Text><CodeView code={preview} /><Row gap="xs" wrap><Button size="sm" icon="copy" onPress={() => void actions.copy()}>{t('Copy Markdown')}</Button><Button size="sm" variant="outline" tone="danger" onPress={actions.clear}>{t('Clear annotations')}</Button></Row></> : null}
  </Stack>
}
