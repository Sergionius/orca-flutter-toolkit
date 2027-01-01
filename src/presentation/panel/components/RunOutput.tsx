import { Box, Button, CodeView, Collapsible, IconButton, Row, Stack } from 'orca'
import { Diagnostics } from './Diagnostics.tsx'
import { ClearRunLogs } from './ClearRunLogs.tsx'
import { read } from 'orca'
import { logLines } from '../state/session.ts'

export type RunOutputProps = {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  openLogs: () => void
  openLogEditor: () => void
  clearLogs: () => Promise<void>
}

// Shorten decorative logger borders only in the preview, never in the stored log.
const compact = (line: string) => line.replace(/([═─])\1{15,}/gu, (_, bar: string) => bar.repeat(12))

// Orca also limits individual CodeView props, independently of the panel size.
export function LogText({ code }: { code: string }) {
  const chunks: string[] = []
  for (let start = 0; start < code.length;) {
    let end = Math.min(start + 8192, code.length)
    if (end < code.length) {
      const newline = code.lastIndexOf('\n', end)
      if (newline > start) end = newline
      else if (/[\uD800-\uDBFF]/.test(code[end - 1])) end--
    }
    chunks.push(code.slice(start, end))
    start = end + (code[end] === '\n' ? 1 : 0)
  }
  return <Box maxHeight={360} scroll="y" gap="none">
    {chunks.map((chunk, index) => <CodeView key={index} code={chunk} lineNumbers={false} wrap maxHeight="none" />)}
  </Box>
}

export function LogButtons({ t, openLogEditor, clearLogs }: Omit<RunOutputProps, 'openLogs'>) {
  const label = t('Open logs in editor')
  return <Row gap="xs" align="center">
    <IconButton size="sm" icon="open-external" label={label} tooltip={label} onPress={openLogEditor} />
    <ClearRunLogs t={t} clear={clearLogs} />
  </Row>
}

export function RunOutput({ t, openLogs, openLogEditor, clearLogs }: RunOutputProps) {
  const lines = read(logLines)
  if (!lines.length) return null
  return <Collapsible title={t('Run output')} defaultOpen>
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs" wrap>
        <Button size="sm" variant="outline" icon="file-text" onPress={openLogs}>{t('Open Logs')}</Button>
        <LogButtons t={t} openLogEditor={openLogEditor} clearLogs={clearLogs} />
      </Row>
      <Diagnostics t={t} />
      <LogText code={lines.map(compact).join('\n')} />
    </Stack>
  </Collapsible>
}
