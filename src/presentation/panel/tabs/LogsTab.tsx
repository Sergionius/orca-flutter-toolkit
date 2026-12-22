import { Box, Button, Callout, Collapsible, Input, Row, Select, Stack, Text } from 'orca'
import { read, set } from 'orca'
import type { RunLogRecord } from '../../../contracts/run-logs.ts'
import { logHistory } from '../state/session.ts'
import { clearArmed, copyMessage, error, historical, level, loading, newAvailable, page, records, search } from '../state/run-logs.ts'

type Actions = { open(): Promise<void>; earlier(): Promise<void>; latest(): Promise<void>; setSearch(value: string): void; setLevel(value: string): void; copy(): Promise<void>; clear(): Promise<void> }
type Props = { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; actions: Actions }
const time = (timestamp: number) => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
function line(record: RunLogRecord, t: Props['t']) {
  const tone = record.level === 'error' ? 'danger' : record.level === 'warning' ? 'warning' : 'neutral'
  return <Text key={record.id} size="xs" tone={tone}>{time(record.timestamp)}  [{t(record.level === 'warning' ? 'Warnings' : record.level === 'error' ? 'Errors' : 'Info')}] {record.message}</Text>
}
export function LogsTab({ t, actions }: Props) {
  const history = read(logHistory); const found = read(records); const currentPage = read(page)
  const hasRun = !!history?.historyId
  if (!hasRun) return <Text muted>{t('No active or completed run is available.')}</Text>
  return <Stack gap="sm">
    <Collapsible title={t('Logs')} defaultOpen>
      {read(error) ? <Callout tone="danger" title={t('Could not read application logs.')}>{read(error)}</Callout> : null}
      {read(newAvailable) ? <Callout tone="accent" title={t('New log messages are available.')}><Button size="sm" onPress={() => void actions.latest()}>{t('Go to latest logs')}</Button></Callout> : null}
      <Input label={t('Search logs')} labelHidden placeholder={t('Search logs')} value={read(search)} onChange={actions.setSearch} />
      <Select label={t('Log level')} value={read(level)} options={[{ value: 'all', label: t('All') }, { value: 'info', label: t('Info') }, { value: 'warning', label: t('Warnings') }, { value: 'error', label: t('Errors') }]} onChange={actions.setLevel} />
      <Row gap="xs" wrap>
        <Button size="sm" variant="outline" disabled={!found.length || !currentPage?.firstId || !currentPage.lastId} onPress={() => void actions.copy()}>{t('Copy matching logs')}</Button>
        {!read(clearArmed) ? <Button size="sm" variant="outline" tone="danger" disabled={!currentPage?.count} onPress={() => set(clearArmed, true)}>{t('Clear application logs')}</Button> : <><Button size="sm" tone="danger" onPress={() => void actions.clear()}>{t('Confirm clear')}</Button><Button size="sm" variant="outline" onPress={() => set(clearArmed, false)}>{t('Cancel')}</Button></>}
      </Row>
      {read(copyMessage) ? <Text muted size="xs">{read(copyMessage) === 'Logs copied.' ? t('Logs copied.') : t('Clipboard is unavailable.')}</Text> : null}
      <Stack gap="xs">
        <Button size="sm" variant="outline" disabled={!currentPage?.hasPrevious || read(loading)} onPress={() => { set(historical, true); void actions.earlier() }}>{t('Earlier')}</Button>
        <Button size="sm" variant="outline" disabled={read(loading) || !read(historical)} onPress={() => void actions.latest()}>{t('Latest')}</Button>
      </Stack>
      {read(loading) && !found.length ? <Text muted>{t('Loading logs…')}</Text> : null}
      {!read(loading) && !found.length ? <Text muted>{currentPage?.matchingCount ? t('No application logs yet.') : (read(search).trim() || read(level) !== 'all') ? t('No logs match the current filters.') : t('No application logs yet.')}</Text> : null}
      <Box maxHeight={360} scroll="y" border background="muted" padding="sm">
        <Stack gap="none">{found.map((record) => line(record, t))}</Stack>
      </Box>
      <Text muted size="xs">{t('{count} matching messages', { count: currentPage?.matchingCount ?? found.length })}</Text>
      {(currentPage?.evicted ?? history.evicted) > 0 ? <Text tone="warning" size="xs">{t('{count} records were evicted. History is incomplete.', { count: currentPage?.evicted ?? history.evicted })}</Text> : null}
    </Collapsible>
  </Stack>
}
