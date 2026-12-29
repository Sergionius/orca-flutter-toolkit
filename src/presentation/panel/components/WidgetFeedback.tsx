import { Button, CodeView, Collapsible, IconButton, Row, Select, Stack, Text, Textarea, read } from 'orca'
import type { WidgetPickerSnapshot } from '../../../contracts/devtools.ts'
import type { WidgetFeedbackAgentsSnapshot, WidgetFeedbackIntent } from '../../../contracts/widget-feedback.ts'
import { formatWidgetFeedbackMarkdown } from '../../../domain/devtools/widget-feedback.ts'
import { feedbackItems, widgetFeedbackMessage, widgetFeedbackSending, type FeedbackState } from '../state/widget-feedback.ts'

type Actions = {
  intent(value: WidgetFeedbackIntent): void
  comment(value: string): void
  target(value: FeedbackState['target']): void
  add(): void
  edit(id: string | null): void
  remove(id: string): void
  clear(): void
  copy(): Promise<void>
  send(): Promise<void>
  loadAgents(): void
  selectAgent(id: string | null): void
}
type Props = {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  picker: WidgetPickerSnapshot | null
  selectedParent: number
  feedback: FeedbackState | null
  agents: WidgetFeedbackAgentsSnapshot | null
  selectedAgentId: string | null
  actions: Actions
}
export function WidgetFeedback({ t, picker, selectedParent, feedback, agents, selectedAgentId, actions }: Props) {
  if (!feedback || !picker?.widget || picker.status !== 'selected') return null
  const selected = [picker.widget, ...picker.widget.parents][selectedParent] ?? picker.widget
  const editing = feedback.editing
  const input = editing ?? feedback.draft
  const preview = formatWidgetFeedbackMarkdown(feedbackItems(feedback, picker, selectedParent))
  const stale = feedback.staleIds.length > 0 || (feedback.staleGeneration === picker.generation && selected.source)
  const stateLabel = { working: t('Working'), blocked: t('Blocked'), waiting: t('Waiting'), done: t('Done') }
  const messages: Record<string, string> = {
    'Enter a comment before adding an annotation.': t('Enter a comment before adding an annotation.'),
    'The annotation limit has been reached.': t('The annotation limit has been reached.'),
    'Clear annotations? Press again to confirm.': t('Clear annotations? Press again to confirm.'),
    'Feedback copied.': t('Copied. Paste into your agent chat.'),
    'Agent list is unavailable.': t('Agent list is unavailable.'),
    'Agent access is not permitted.': t('Agent access is not permitted.'),
    'Agent workspace could not be verified.': t('Agent workspace could not be verified.'),
    'The selected AI agent is no longer available.': t('The selected AI agent is no longer available.'),
    'Feedback accepted by the terminal.': t('Feedback accepted by the terminal.'),
    'Feedback could not be sent.': t('Feedback could not be sent.')
  }
  const message = read(widgetFeedbackMessage)
  const sending = read(widgetFeedbackSending)
  const recipient = agents?.agents.find(agent => agent.id === selectedAgentId && agent.canSend)
  const available = agents?.agents.some(agent => agent.canSend)
  const intent = <Select label={t('Feedback type')} value={input.intent} options={[{ value: 'change', label: t('Change') }, { value: 'question', label: t('Question') }]} onChange={value => actions.intent(value as WidgetFeedbackIntent)} />
  const editor = <Textarea label={t('Message to agent')} rows={3} value={input.comment} placeholder={t('Describe the change or ask a question')} onChange={actions.comment} />
  if (editing) return <Stack gap="xs">
    <Text weight="semibold">{t('Edit')}: {editing.widgetName}</Text>
    {editor}{intent}
    <Row gap="xs" wrap>
      <Button size="sm" disabled={!input.comment.trim()} onPress={actions.add}>{t('Save annotation')}</Button>
      <Button size="sm" variant="outline" onPress={() => actions.edit(null)}>{t('Cancel editing')}</Button>
    </Row>
  </Stack>
  return <Stack gap="xs">
    {stale ? <Text size="xs" tone="warning">{t('Source positions may be outdated after refresh. Pick again to verify.')}</Text> : null}
    {editor}
    {feedback.annotations.length ? <Select label={t('Copy or send')} value={feedback.target} options={[{ value: 'draft', label: t('Current draft') }, { value: 'list', label: t('Annotation list') }]} onChange={value => actions.target(value === 'draft' ? 'draft' : 'list')} /> : null}
    {agents?.agents.length ? <Row align="center" gap="xs">
      <Select label={t('AI agent')} labelHidden value={selectedAgentId ?? 'none'} options={[{ value: 'none', label: t('Select an agent') }, ...agents.agents.map(agent => ({ value: agent.id, label: `${agent.label} · ${stateLabel[agent.state]}`, disabled: !agent.canSend }))]} onChange={value => actions.selectAgent(value === 'none' ? null : value)} />
      <IconButton size="sm" icon="refresh" label={t('Refresh agents')} onPress={actions.loadAgents} />
    </Row> : null}
    {agents?.status === 'unavailable' ? <Text tone="warning" size="xs">{messages[agents.error ?? 'Agent list is unavailable.'] ?? agents.error}</Text> : null}
    {!available ? <Text size="xs" muted>{agents?.agents.length ? t('No agent is ready. Wait for a session to finish or copy the message.') : t('Open Pi, Codex or Claude Code in this workspace, then refresh. Or copy the message into your chat.')}</Text> : null}
    <Row gap="xs" wrap>
      <Button size="sm" variant={available ? 'solid' : 'outline'} disabled={!recipient || !preview || sending} onPress={() => void actions.send()}>{sending ? t('Sending…') : t('Send to Agent')}</Button>
      <Button size="sm" variant={available ? 'outline' : 'solid'} icon="copy" disabled={!preview} onPress={() => void actions.copy()}>{t('Copy for chat')}</Button>
      {!agents?.agents.length ? <IconButton size="sm" icon="refresh" label={t('Refresh agents')} onPress={actions.loadAgents} /> : null}
    </Row>
    {message ? <Text tone={message === 'Feedback copied.' || message === 'Feedback accepted by the terminal.' ? 'success' : 'warning'} size="xs">{messages[message] ?? message}</Text> : null}
    <Collapsible title={feedback.annotations.length ? t('{count} annotations', { count: feedback.annotations.length }) : t('Message options')} defaultOpen={false}>
      <Stack gap="xs">
        {intent}
        <Button size="sm" variant="outline" icon="add" disabled={!input.comment.trim()} onPress={actions.add}>{t('Add annotation')}</Button>
        {feedback.annotations.map((item, index) => <Stack key={item.id} gap="none">
          <Text weight="semibold" size="xs">{index + 1}. {item.widgetName} · {t(item.intent === 'change' ? 'Change' : 'Question')}</Text>
          <Text size="xs" truncate>{item.comment}</Text>
          <Row gap="xs">
            <Button size="sm" variant="outline" disabled={sending} onPress={() => actions.edit(item.id)}>{t('Edit')}</Button>
            <Button size="sm" variant="outline" onPress={() => actions.remove(item.id)}>{t('Delete')}</Button>
          </Row>
        </Stack>)}
        {feedback.annotations.length ? <Button size="sm" variant="outline" tone="danger" onPress={actions.clear}>{t('Clear annotations')}</Button> : null}
        {preview ? <><Text weight="semibold" size="xs">{t('Markdown preview')}</Text><CodeView code={preview} /></> : null}
      </Stack>
    </Collapsible>
  </Stack>
}
