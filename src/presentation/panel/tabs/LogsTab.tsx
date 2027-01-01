import { Box, Button, Callout, Input, Row, Select, Stack, Table, Text, read, set } from 'orca'
import { Diagnostics } from '../components/Diagnostics.tsx'
import { LogButtons, LogText } from '../components/RunOutput.tsx'
import { logHistory } from '../state/session.ts'
import { copyMessage, error, level, loading, matches, search, selectedRecord } from '../state/run-logs.ts'

type Actions = { open(): Promise<void>; copy(): Promise<void>; clear(): Promise<void> }
type Props = { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; actions: Actions; openLogEditor: () => void }
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

// Orca rejects the entire panel above 512 KiB. Reserve space for controls and
// node metadata, and bound escaped UTF-8 size even in panels without TextEncoder.
function displaySize(text: string) {
  return JSON.stringify(text).replace(/[^\x00-\x7f]/g, 'xxx').length
}
function preview(text: string, budget: number) {
  if (text.length <= budget && displaySize(text) <= budget) return text
  let size = 0, end = 0
  for (const char of text) {
    size += char < ' ' ? 6 : char > '~' ? 3 * char.length : char === '"' || char === '\\' ? 2 : 1
    if (size > budget) break
    end += char.length
  }
  return text.slice(0, end) + '…'
}

export function LogsTab({ t, actions, openLogEditor }: Props) {
  const history = read(logHistory)
  if (!history) return <Text muted>{t('No active or completed run is available.')}</Text>
  const found = read(matches)
  const labels = { info: t('Info'), warning: t('Warnings'), error: t('Errors') }
  const compact = found.some(row => row.message.length > 8192) ||
    found.reduce((total, row) => total + 160 + displaySize(row.message), 0) > 440_000
  const budget = Math.min(512, Math.floor(190_000 / Math.max(1, found.length)))
  const selected = read(selectedRecord)
  const detail = compact && found.find(row => String(row.id) === selected)
  return <Stack gap="xs">
    <Diagnostics t={t} />
    <Input label={t('Search logs')} labelHidden placeholder={t('Search logs')} value={read(search)} onChange={value => set(search, value)} />
    <Select label={t('Log level')} labelHidden value={read(level)} options={[{ value: 'all', label: t('All') }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))]} onChange={value => set(level, value as keyof typeof labels | 'all')} />
    <Row justify="between" align="center" gap="xs" wrap>
      <Button size="sm" variant="outline" icon="copy" disabled={!found.length} onPress={() => void actions.copy()}>{t('Copy matching logs')}</Button>
      <LogButtons t={t} openLogEditor={openLogEditor} clearLogs={actions.clear} />
    </Row>
    {read(copyMessage) ? <Text muted size="xs">{read(copyMessage) === 'Logs copied.' ? t('Logs copied.') : t('Clipboard is unavailable.')}</Text> : null}
    {read(error) ? <Callout tone="danger" title={t('Could not read application logs.')}>
      <Text>{read(error)}</Text><Button size="sm" onPress={() => void actions.open()}>{t('Retry')}</Button>
    </Callout> : null}
    {compact ? <Stack gap="xs">
      <Text muted size="xs">{t('Select a row to read the full message.')}</Text>
      <Table label={t('Logs')} columns={[{ key: 'entry', label: t('Logs') }]} maxHeight="lg" selectionMode="single"
        selected={detail ? [selected] : []} onSelectionChange={({ keys }) => set(selectedRecord, keys[0] ?? '')}
        rows={found.map(row => ({ key: String(row.id), cells: { entry: `${clock.format(row.timestamp)} [${labels[row.level]}] ${preview(row.message, budget)}` } }))} />
      {detail ? <LogText code={detail.message} /> : null}
    </Stack> : found.length ? <Box maxHeight={480} scroll="y" border background="muted" padding="xs" gap="none">
      {/* One text child per record keeps 2,000 messages below Orca's 5,000-node limit. */}
      {found.map(record => <Text key={record.id} size="xs" tone={record.level === 'error' ? 'danger' : record.level === 'warning' ? 'warning' : 'neutral'}>{`${clock.format(record.timestamp)} [${labels[record.level]}] ${record.message}`}</Text>)}
    </Box> : !read(error) ? <Text muted>{read(loading) ? t('Loading logs…') : history.count ? t('No logs match the current filters.') : t('No application logs yet.')}</Text> : null}
    {found.length ? <Text muted size="xs">{t('{count} matching messages', { count: found.length })}</Text> : null}
    {history.evicted > 0 ? <Text tone="warning" size="xs">{t('{count} records were evicted. History is incomplete.', { count: history.evicted })}</Text> : null}
  </Stack>
}
