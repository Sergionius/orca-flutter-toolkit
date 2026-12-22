import { Box, Button, Collapsible, Stack, Text } from 'orca'
import { read } from 'orca'
import { logLines } from '../state/session.ts'

export type RunOutputProps = {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  openLogs: () => void
}

export function RunOutput({ t, openLogs }: RunOutputProps) {
  const lines = read(logLines)
  if (!lines.length) return null
  return <Collapsible title={t('Run output')} defaultOpen>
    <Stack gap="xs">
      <Box maxHeight={96} scroll="y"><Text size="xs">{lines.slice(-5).map((line) => line.length > 240 ? `${line.slice(0, 237)}…` : line).join('\n')}</Text></Box>
      <Button size="sm" variant="outline" icon="file-text" onPress={openLogs}>{t('Open Logs')}</Button>
    </Stack>
  </Collapsible>
}
