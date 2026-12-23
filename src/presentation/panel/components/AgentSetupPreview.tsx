import { Button, CodeView, Stack, Text } from 'orca'
import type { AgentSetupPreview } from '../../../contracts/agent.ts'

export function AgentSetupPreview({ t, preview, apply, busy }: { t: (text: string) => string; preview: AgentSetupPreview; apply: () => void; busy: boolean }) {
  const files = preview.instruction?.files ?? []
  return <Stack gap="none">
    <Text weight="semibold" size="xs">{t('Preview changes')}</Text>
    {preview.cli ? <Text size="xs">{t('Computer change')}: {t('Install or update the Flutter CLI.')}</Text> : <Text tone="warning" size="xs">{t('These instructions mention the CLI; install it or tell agents that the command may be unavailable.')}</Text>}
    {files.map((file) => <Stack key={file.file} gap="none"><Text size="xs">{file.file} · {file.state}</Text><CodeView code={file.preview} /></Stack>)}
    <Text muted size="xs">{t('Project files may be committed to Git and affect other team members.')}</Text>
    <Text muted size="xs">{t('Agents already running may need a new session to read updated instructions.')}</Text>
    <Button size="sm" disabled={busy} onPress={apply}>{t('Apply selected changes')}</Button>
  </Stack>
}
