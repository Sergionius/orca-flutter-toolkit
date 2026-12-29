import { Button, CodeView, Row, Select, Stack, Text, Textarea } from 'orca'
import { read } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackAgentsSnapshot, WidgetFeedbackSnapshot, WidgetFeedbackIntent } from '../../../contracts/widget-feedback.ts'
import { formatWidgetFeedbackMarkdown } from '../../../domain/devtools/widget-feedback.ts'
import { widgetFeedbackMessage, widgetFeedbackSending, widgetFeedbackSendArmed } from '../state/widget-feedback.ts'

type Actions = { intent(value: WidgetFeedbackIntent): void; comment(value: string): void; add(): void; edit(id: string): void; remove(id: string): void; clear(): void; copy(): Promise<void>; send(): Promise<void>; loadAgents(): void; selectAgent(id: string | null): void }
export function WidgetFeedback({ t, picker, selectedParent, feedback, agents, selectedAgentId, actions }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; picker: WidgetPickerSnapshot | null; selectedParent: number; feedback: WidgetFeedbackSnapshot | null; agents: WidgetFeedbackAgentsSnapshot | null; selectedAgentId: string | null; actions: Actions }) {
  if (!feedback || !picker?.widget) return null
  const widget = picker.widget; const candidates = [{ name: widget.name, source: widget.source }, ...widget.parents]
  const selected = candidates[Math.min(selectedParent, candidates.length - 1)] ?? candidates[0]
  const preview = formatWidgetFeedbackMarkdown(feedback.annotations)
  const stateLabel: Record<string, string> = { working: t('Working'), blocked: t('Blocked'), waiting: t('Waiting'), done: t('Done') }
  const messages: Record<string, string> = {
    'Select a widget before adding an annotation.': t('Select a widget before adding an annotation.'),
    'Enter a comment before adding an annotation.': t('Enter a comment before adding an annotation.'),
    'The annotation limit has been reached.': t('The annotation limit has been reached.'),
    'Clear annotations? Press again to confirm.': t('Clear annotations? Press again to confirm.'),
    'Add at least one annotation before copying.': t('Add at least one annotation before copying.'),
    'Feedback copied.': t('Feedback copied.'),
    'Agent list is unavailable.': t('Agent list is unavailable.'),
    'Agent access is not permitted.': t('Agent access is not permitted.'),
    'Agent workspace could not be verified.': t('Agent workspace could not be verified.'),
    'Select an available AI agent and add at least one annotation.': t('Select an available AI agent and add at least one annotation.'),
    'The selected AI agent is no longer available.': t('The selected AI agent is no longer available.'),
    'Review the message and press Send to Agent again to confirm.': t('Review the message and press Send to Agent again to confirm.'),
    'Feedback accepted by the terminal.': t('Feedback accepted by the terminal.'),
    'Feedback could not be sent.': t('Feedback could not be sent.')
  }
  return <Stack gap="xs">
    <Text weight="semibold">{t('Widget feedback')}</Text>
    <Select label={t('Feedback type')} value={feedback.draft.intent} options={[{ value: 'change', label: t('Change') }, { value: 'question', label: t('Question') }]} onChange={(value) => actions.intent(value as WidgetFeedbackIntent)} />
    <Text muted size="xs">{t('For')}: {selected?.name ?? widget.name}</Text>
    <Textarea label={t('Comment')} rows={4} value={feedback.draft.comment} placeholder={t('Describe the change or ask a question')} onChange={actions.comment} />
    <Row gap="xs" wrap><Button size="sm" variant="outline" icon="add" disabled={!feedback.draft.comment.trim()} onPress={actions.add}>{t('Add annotation')}</Button><Text muted size="xs">{t('{count} annotations', { count: feedback.annotations.length })}</Text></Row>
    {read(widgetFeedbackMessage) ? <Text tone="warning" size="xs">{messages[read(widgetFeedbackMessage)!] ?? read(widgetFeedbackMessage)}</Text> : null}
    {feedback.annotations.map((item, index) => <Stack key={item.id} gap="none"><Text weight="semibold" size="xs">{index + 1}. {item.widgetName} · {t(item.intent === 'change' ? 'Change' : 'Question')}</Text><Text size="xs" truncate>{item.comment}</Text><Row gap="xs"><Button size="sm" variant="outline" onPress={() => actions.edit(item.id)}>{t('Edit')}</Button><Button size="sm" variant="outline" onPress={() => actions.remove(item.id)}>{t('Delete')}</Button></Row></Stack>)}
    <Stack gap="xs"><Text weight="semibold" size="xs">{t('AI agent')}</Text><Button size="sm" variant="outline" onPress={actions.loadAgents}>{t('Refresh agents')}</Button>{agents?.status === 'unavailable' ? <Text tone="warning" size="xs">{messages[agents.error ?? 'Agent list is unavailable.'] ?? agents.error}</Text> : null}{agents?.agents.length ? <Select label={t('AI agent')} value={selectedAgentId ?? ''} options={[{ value: '', label: t('Select an agent') }, ...agents.agents.map((agent) => ({ value: agent.id, label: `${agent.label} · ${stateLabel[agent.state] ?? agent.state}`, disabled: !agent.canSend }))]} onChange={(value) => actions.selectAgent(value || null)} /> : agents?.status === 'ready' ? <Text muted size="xs">{t('No available AI agents.')}</Text> : null}</Stack>
    {feedback.annotations.length ? <><Text weight="semibold" size="xs">{t('Markdown preview')}</Text><CodeView code={preview} /><Text muted size="xs">{t('Workspace')}: {feedback.context?.workspaceId} · {t('Recipient')}: {agents?.agents.find((agent) => agent.id === selectedAgentId)?.label ?? t('Select an agent')}</Text><Row gap="xs" wrap><Button size="sm" icon="copy" onPress={() => void actions.copy()}>{t('Copy Markdown')}</Button><Button size="sm" variant="outline" tone="danger" onPress={actions.clear}>{t('Clear annotations')}</Button>{selectedAgentId ? <Button size="sm" disabled={read(widgetFeedbackSending)} onPress={() => void actions.send()}>{read(widgetFeedbackSending) ? t('Sending…') : read(widgetFeedbackSendArmed) ? t('Confirm Send') : t('Send to Agent')}</Button> : null}</Row></> : null}
  </Stack>
}
