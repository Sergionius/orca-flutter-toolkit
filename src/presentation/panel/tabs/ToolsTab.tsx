import { compareHint } from '../shared/compare.ts'
import type { CommandOutput } from '../../../contracts/commands.ts'
import { host, Button, plugin, Collapsible, Input, List, Row, Stack, Text, set, read } from 'orca'
import { devices, selected } from '../state/workspace.ts'
import { logStream } from '../state/session.ts'
import { nativeLogs, logSearch, sdkInfoData } from '../state/tools.ts'
import { localizations } from '../state/packages.ts'
import { TOOL_GROUPS } from '../shared/tool-groups.ts'
import { ToolList } from '../components/ToolList.tsx'
import { LocalizationsView } from '../components/LocalizationsView.tsx'
import type { PackageActions } from '../actions/packages.ts'
import type { SdkInfoSnapshot } from '../../../contracts/quality.ts'
import { AgentIntegration } from '../components/AgentIntegration.tsx'
import { agentIntegration, compareNotice, figmaDraft } from '../state/tools.ts'

export function ToolsTab({ t, run, openSettings, packageActions, loadSdkInfo, actions, workspaceId }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; run: (id: string) => void; openSettings: () => void; packageActions: PackageActions; loadSdkInfo: () => void; actions: { startStream(): void; stopStream(): void; readLogs(): void; clearLogs(): void; refreshAgentIntegration(): void; loadAgentSetup(): void; prepareAgentSetup(value: import('../../../contracts/agent.ts').AgentSetupRequest): void; applyAgentSetup(): void; checkAgentSetup(): void; updateAgentSetup(value: import('../../../contracts/agent.ts').AgentSetupRequest): void; removeAgentSetup(value: import('../../../contracts/agent.ts').AgentSetupRequest): void }; workspaceId: string | null }) {
  const audit = read(localizations); const logs = read(nativeLogs); const stream = read(logStream); const query = read(logSearch).trim().toLowerCase(); const emulator = read(devices).find((d) => d.id === read(selected))
  const canReadLogs = emulator && ((emulator.platformType === 'android' && /^emulator-[0-9]+$/.test(emulator.id)) || (emulator.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(emulator.id)))
  const streamLines = stream ? stream.lines.filter((line) => !query || line.toLowerCase().includes(query)).slice(-60).join('\n').slice(-6500) : ''
  const notice = read(compareNotice)
  const feedback = notice?.workspaceId === workspaceId ? notice : null
  async function openCompare(saved = false) {
    if (!workspaceId) return
    set(figmaDraft, '')
    const loading = { workspaceId, busy: true, text: t('Loading…') }
    set(compareNotice, loading)
    try {
      const reply = await plugin.request('flutter.compare.open', {workspaceId}) as CommandOutput<'flutter.compare.open'>
      if (read(compareNotice) !== loading) return
      const needsToken = reply.tokenState === 'missing'
      const hint = reply.tokenState === 'saved' ? t('Look for Figma Compare in the main editor, next to your open files.') : compareHint(t, reply.tokenState, reply.running)
      set(compareNotice, {workspaceId, text: saved ? `${t('Token saved')}. ${hint}` : hint, needsToken, warning: reply.tokenState === 'unavailable'})
    } catch (error) {
      if (read(compareNotice) !== loading) return
      const text = error instanceof Error && error.message.includes('Select a local Flutter project first.')
        ? t('Select a local Flutter project first.') : t('Could not open Figma Compare.')
      set(compareNotice, {workspaceId, text: saved ? `${t('Token saved')}. ${text}` : text, warning: true})
    }
  }
  async function saveToken(value: string) {
    if (!workspaceId || !read(compareNotice)?.needsToken) return
    const token = value.trim()
    if (!token) return
    set(figmaDraft, '')
    const saving = {workspaceId, busy:true, text:t('Loading…')}
    set(compareNotice, saving)
    try {
      if ((await host.call('secrets.protection', {})).status !== 'os-keyring') throw new Error()
      if (read(compareNotice) !== saving) return
      await host.call('secrets.set', {key:'figmaToken', value:token})
    } catch {
      if (read(compareNotice) === saving) set(compareNotice, {workspaceId, warning:true, text:t('Secure storage unavailable.')})
      return
    }
    if (read(compareNotice) === saving) await openCompare(true)
  }
  return <Stack gap="sm">
    <Button size="sm" variant="outline" disabled={!workspaceId || feedback?.busy} onPress={() => void openCompare()}>{t('Figma Compare')}</Button>
    {feedback ? <Text size="xs" tone={feedback.warning ? 'warning' : 'neutral'}>{feedback.text}</Text> : null}
    {feedback?.needsToken ? <Stack gap="sm">
      <Input type="password" label={t('Figma token')} maxLength={1024} onChange={value => set(figmaDraft, value)} onSubmit={value => void saveToken(value)} />
      <Row gap="sm" wrap>
        <Button size="sm" disabled={!read(figmaDraft).trim()} onPress={() => void saveToken(read(figmaDraft))}>{t('Save and open comparison')}</Button>
        <Button size="sm" variant="outline" onPress={() => { set(figmaDraft, ''); set(compareNotice, null) }}>{t('Cancel')}</Button>
      </Row>
    </Stack> : null}
    <AgentIntegration t={t} state={read(agentIntegration)} refresh={() => { actions.refreshAgentIntegration(); actions.loadAgentSetup() }} restart={() => run('restart')} openSettings={openSettings} setupActions={{ prepare: actions.prepareAgentSetup, apply: actions.applyAgentSetup, check: actions.checkAgentSetup, update: actions.updateAgentSetup, remove: actions.removeAgentSetup }} />
    <Collapsible title={t('SDK info')}><Button size="sm" variant="outline" onPress={loadSdkInfo}>{t('Show SDK info')}</Button>{(() => { const info = read(sdkInfoData); if (!info || info.workspaceId !== workspaceId) return null; const sdk = info.sdk; const lines = sdk ? [sdk.frameworkVersion ? `Flutter ${sdk.frameworkVersion}${sdk.channel ? ` · ${sdk.channel}` : ''}` : null, sdk.dartSdkVersion ? `Dart ${sdk.dartSdkVersion}` : null, sdk.devToolsVersion ? `DevTools ${sdk.devToolsVersion}` : null].filter(Boolean) : []; return <Stack gap="none">{sdk ? <Text size="xs">{lines.join(' · ')}{sdk.flutterRoot ? `\n${sdk.flutterRoot}` : ''}</Text> : <Text tone="warning" size="xs">{t('flutter --version --machine did not answer with data.')}</Text>}<Text muted size="xs">{info.fvm.pinned ? (info.fvm.version ? t('FVM pins this project to {version}.', { version: info.fvm.version }) : t('FVM is active, but the pin has no readable version.')) : t('This SDK is not pinned by FVM.')}</Text><Text muted size="xs">{t('Upgrades are not run for you: use Flutter Upgrade or FVM in your terminal.')}</Text></Stack> })()}</Collapsible>
    <Collapsible title={t('Native logs')}><Text muted size="xs">{t('On-demand snapshot of device errors; may include other apps. Never sent to an agent.')}</Text><Row gap="xs"><Button size="sm" variant="outline" disabled={!canReadLogs || (stream !== null && stream.state !== 'stopped')} onPress={actions.startStream}>{t('Stream native errors')}</Button>{stream && stream.state !== 'stopped' ? <Button size="sm" variant="outline" onPress={actions.stopStream}>{t('Stop stream')}</Button> : null}</Row>{stream && stream.state !== 'stopped' ? <Text muted size="xs">{stream.source} · {t('streaming')}</Text> : null}{stream?.error ? <Text tone="warning" size="xs">{stream.error}</Text> : null}<Button disabled={!canReadLogs} onPress={actions.readLogs}>{t('Read native errors')}</Button>{logs && logs.id === read(selected) ? <Stack gap="none"><Text muted size="xs">{logs.source}</Text><Input label={t('Filter logs')} value={read(logSearch)} onChange={(v) => set(logSearch, v)} /><Button size="sm" variant="outline" onPress={actions.clearLogs}>{t('Clear logs')}</Button><Text size="xs">{logs.lines.filter((line) => !query || line.toLowerCase().includes(query)).slice(-40).join('\n').slice(-6500)}</Text></Stack> : null}{stream && (stream.state === 'running' || stream.lines.length) ? <Stack gap="none"><Text muted size="xs">{stream.source}{stream.dropped ? ` · ${t('{count} older lines dropped', { count: stream.dropped })}` : ''}</Text>{!read(nativeLogs) ? <Input label={t('Filter logs')} value={read(logSearch)} onChange={(v) => set(logSearch, v)} /> : null}<Text size="xs">{streamLines}</Text></Stack> : null}</Collapsible>
    <Collapsible title={t('Localizations')}><LocalizationsView t={t} actions={packageActions} /></Collapsible>
    {TOOL_GROUPS.map((group) => <Collapsible key={group.title} title={t(group.title)}><ToolList tools={group.tools} run={run} t={t} /></Collapsible>)}
  </Stack>
}
