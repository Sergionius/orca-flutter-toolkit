import { IconButton, Row, Text, read } from 'orca'
import { clearFailed } from '../state/run-logs.ts'
import { logHistory } from '../state/session.ts'

export function ClearRunLogs({ t, clear }: { t: (text: string) => string; clear: () => Promise<void> }) {
  const label = t('Clear application logs')
  return <Row gap="xs" align="center" wrap>
    {read(clearFailed) ? <Text size="xs" tone="danger">{t('Could not clear application logs.')}</Text> : null}
    <IconButton size="sm" icon="delete" label={label} tooltip={label} disabled={!read(logHistory)?.count} onPress={() => void clear()} />
  </Row>
}
