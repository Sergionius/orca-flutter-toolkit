import { Badge, Button, Collapsible, Heading, IconButton, Row, Stack, Text } from 'orca'
import { read, set } from 'orca'
import { pending } from '../state/operations.ts'
import { loadingDevices, loadingEmulators } from '../state/workspace.ts'
import { build, runError, session, status, progress } from '../state/session.ts'
import { canRerun } from '../state/session.ts'
import { tab } from '../state/navigation.ts'
import { widgetPicker } from '../state/devtools.ts'

export type HeaderProps = {
  t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string
  busy: boolean
  needsDevice: boolean
  start: () => void
  act: (id: string) => void
  loadPackages: () => void
  refresh: () => void
  building: boolean
  result: { tone: string; text: string } | null
  pickWidget: () => void
  cancelPick: () => void
}

export function Header({ t, busy, needsDevice, start, act, loadPackages, refresh, building, result, pickWidget, cancelPick }: HeaderProps) {
  const current = read(session)
  const state = read(status)
  const canReload = state === 'running' && current?.mode === 'debug' && current.canReload
  const pickerStatus = read(widgetPicker)?.status
  const picking = pickerStatus === 'connecting' || pickerStatus === 'waiting' || pickerStatus === 'loading'
  const loading = read(loadingDevices) || read(loadingEmulators)
  const message = result
  const error = message?.tone === 'danger' ? message.text : read(runError)
  const job = read(build)
  const stateLabel = job?.state === 'cancelling' ? 'Cancelling' : building ? 'Building' : loading ? 'Loading' : state.charAt(0).toUpperCase() + state.slice(1)
  // A resting panel says nothing: the status bar already shows "Flutter: Idle".
  const atRest = !error && !building && !loading && state === 'idle' && !current
  return <Stack gap="xs">
    <Row justify="between" align="center"><Heading>Flutter</Heading>
      {atRest ? null : <Badge tone={error ? 'danger' : building ? 'warning' : loading ? 'accent' : state === 'running' ? 'success' : current ? 'warning' : 'neutral'}>{error ? t('Error') : t(stateLabel)}</Badge>}
      <Row gap="none">
        <IconButton size="sm" icon="package" label={t('Packages')} tooltip={t('Packages')} variant={read(tab) === 'packages' ? 'solid' : 'ghost'} tone={read(tab) === 'packages' ? 'accent' : 'neutral'} onPress={() => { set(tab, 'packages'); loadPackages() }} />
        <IconButton size="sm" icon="warning" label={t('Problems')} tooltip={t('Problems')} variant={read(tab) === 'problems' ? 'solid' : 'ghost'} tone={read(tab) === 'problems' ? 'accent' : 'neutral'} onPress={() => set(tab, 'problems')} />
        <IconButton size="sm" icon="settings" label={t('Settings')} tooltip={t('Settings')} variant={read(tab) === 'settings' ? 'solid' : 'ghost'} tone={read(tab) === 'settings' ? 'accent' : 'neutral'} onPress={() => set(tab, 'settings')} />
        <IconButton size="sm" icon="refresh" tooltip={t('Refresh devices and configurations')} label={t('Refresh')} disabled={busy} onPress={refresh} />
      </Row></Row>
    <Row gap="xs" wrap>
      <Button size="sm" icon="play" disabled={busy || needsDevice} onPress={start}>{t('Run')}</Button>
      <Button size="sm" variant="outline" icon="zap" disabled={!canReload} onPress={() => act('hotReload')}>{t('Reload')}</Button>
      <Button size="sm" variant="outline" icon="refresh" disabled={!canReload} onPress={() => act('hotRestart')}>{t('Restart')}</Button>
      <IconButton size="sm" tone="danger" icon="stop" label={t('Stop')} tooltip={t('Stop')} disabled={!current || state === 'stopping'} onPress={() => act('stop')} />
    </Row>
    {picking ? <Stack gap="xs">
      <Text tone="accent" weight="semibold">{pickerStatus === 'loading' ? t('Reading selected widget…') : t('On your phone or emulator, tap the part of the app you want to discuss.')}</Text>
      <Row><Button size="sm" variant="outline" icon="close" onPress={cancelPick}>{t('Cancel')}</Button></Row>
    </Stack> : <Row><Button size="sm" variant="outline" icon="search" disabled={!canReload} onPress={pickWidget}>{t('Select widget for AI agent')}</Button></Row>}
    {loading ? <Text muted>{t('Updating devices…')}</Text> : read(pending) ? <Text muted>{t('Updating selection…')}</Text> : needsDevice ? <Text muted>{t('Select a device to run.')}</Text> : null}
    {current ? <Text muted truncate>{[current.device, current.mode, read(progress)].filter(Boolean).join(' · ')}</Text> : null}
    {building ? <Text muted truncate>{t('Building {target} · {mode}', { target: job?.target.toUpperCase(), mode: job?.mode })}</Text> : null}
    {error ? <Text tone="danger">{error.split('\n')[0].slice(0, 180)}</Text> : message ? <Text muted size="xs" truncate>{message.text}</Text> : null}
    {error && (error.length > 180 || error.includes('\n')) ? <Collapsible title={t('Error details')}><Text size="xs">{error}</Text></Collapsible> : null}
  </Stack>
}
