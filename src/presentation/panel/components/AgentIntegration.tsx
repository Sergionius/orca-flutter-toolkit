import { settings } from '../state/settings.ts'
import { AGENT_FEATURE_KEYS } from '../../../domain/agent/features.ts'
import { SETTING_TITLES } from '../shared/settings.ts'
import { reportError } from '../shared/feedback.ts'
import { Button, Checkbox, Collapsible, Select, Stack, Text, read, set, Switch, host } from 'orca'
import type { AgentIntegrationState, AgentSetupRequest } from '../../../contracts/agent.ts'
import { agentSetup, agentSetupBusy, agentSetupPreview, agentSetupResult, agentSetupAgents, agentSetupClaude, agentSetupCli } from '../state/tools.ts'
import { AgentSetupPreview } from './AgentSetupPreview.tsx'

function reasonLabel(t: (text: string) => string, state: AgentIntegrationState): string {
  if (state.reasonCode === 'waiting_for_agent') return t('The agent is waiting for input.')
  if (state.reasonCode === 'manual_restart_required') return t('These changes require Hot Restart.')
  if (state.reasonCode === 'file_state_unreliable') return t('File state could not be verified.')
  if (state.reasonCode === 'native_rebuild_required') return t('Native changes require a new Run.')
  return state.reason ?? ''
}
function observationLabel(t: (text: string) => string, state: string): string {
  if (state === 'disabled') return t('Disabled')
  if (state === 'unavailable') return t('Unavailable')
  if (state === 'waiting') return t('Waiting for this package’s Flutter session')
  if (state === 'tracking') return t('Running')
  if (state === 'refreshing') return t('Reloading')
  if (state === 'reload complete') return t('Reload')
  if (state === 'restart complete' || state === 'manual action required') return t('Restart')
  if (state === 'error') return t('Error')
  return t('Idle')
}
function cliLabel(t: (text: string) => string, state: string): string {
  if (state === 'installed') return t('Installed')
  if (state === 'absent') return t('Not installed')
  if (state === 'manual') return t('manual')
  if (state === 'outdated') return t('outdated')
  if (state === 'damaged') return t('damaged')
  if (state === 'conflict') return t('conflict')
  if (state === 'node-unavailable') return t('node-unavailable')
  if (state === 'unsupported') return t('unsupported')
  return t('Unavailable')
}
function instructionLabel(t: (text: string) => string, state: string): string {
  if (state === 'missing') return t('missing')
  if (state === 'current') return t('current')
  if (state === 'outdated') return t('outdated')
  if (state === 'modified') return t('modified')
  if (state === 'corrupt') return t('corrupt')
  return t('not selected')
}

export function AgentIntegration({ t, state, refresh, restart, openSettings, setupActions }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; state: AgentIntegrationState | null; refresh: () => void; restart: () => void; openSettings: () => void; setupActions: { prepare(value: AgentSetupRequest): void; apply(): void; check(): void; update(value: AgentSetupRequest): void; remove(value: AgentSetupRequest): void } }) {
  const setup = read(agentSetup)
  const preview = read(agentSetupPreview)
  const busy = read(agentSetupBusy)
  const result = read(agentSetupResult)
  const request = (cli: boolean, agents: boolean, claude: boolean, location: 'workspace' | 'package' = setup?.location ?? 'workspace'): AgentSetupRequest => ({ cli, agents, claude, location })
  const selected = request(read(agentSetupCli), read(agentSetupAgents), read(agentSetupClaude))
  return <Collapsible title={t('Agent Integration')}><Stack gap="sm">
    <Stack gap="xs">
    <Text size="xs">{t('Automatic refresh')}: {state ? t(state.mode === 'reload' ? 'Reload only' : state.mode === 'off' ? 'Off' : 'Smart') : '—'}</Text>
    <Text size="xs">{t('Observation')}: {state ? observationLabel(t, state.status) : t('Loading…')}</Text>
    {state?.reason ? <Text tone="warning" size="xs">{reasonLabel(t, state)}</Text> : null}
    {state?.lastMessage ? <Text muted size="xs">{state.lastMessage}</Text> : null}
    {state?.agentEvents === 'unavailable' ? <Text tone="warning" size="xs">{t('Agent event permission is unavailable.')}</Text> : null}
    {state?.agentBridge === 'disabled' ? <Text muted size="xs">{t('Agent Bridge is disabled; automatic refresh still works.')}</Text> : null}
    <Text size="xs">{t('Agent Bridge')}: {state?.agentBridge === 'enabled' ? t('Connected') : state?.agentBridge === 'disabled' ? t('Disabled') : t('Unavailable')}</Text>
    <Text size="xs">{t('Flutter CLI')}: {setup ? cliLabel(t, setup.cli.state) : t('Loading…')}</Text>
    <Text size="xs">AGENTS.md: {setup ? instructionLabel(t, setup.agents.state) : t('Loading…')}</Text>
    <Text size="xs">CLAUDE.md: {setup ? instructionLabel(t, setup.claude.state) : t('Loading…')}</Text>
    {setup?.cli.reason ? <Text size="xs" tone="warning">{setup.cli.reason}</Text> : null}
    {setup?.partial ? <Text tone="warning" size="xs">{t('Integration is partially configured.')}</Text> : null}
    </Stack>
    <Stack gap="sm">
    {AGENT_FEATURE_KEYS.map(key => <Switch key={key} label={t(SETTING_TITLES[key])} checked={(read(settings)?.[key] ?? state?.features?.[key]) !== false} onChange={value => {
      void host.call('settings.set', {key,value}).then(() => { set(settings, {...read(settings),[key]:value}); refresh() }).catch(reportError)
    }} />)}
    </Stack>
    <Button size="sm" variant="outline" disabled={busy} onPress={refresh}>{t('Refresh status')}</Button>
    <Button size="sm" variant="outline" onPress={openSettings}>{t('Configure automatic refresh in Settings')}</Button>
    <Button size="sm" disabled={busy} onPress={() => setupActions.prepare(selected)}>{t('Set up agent integration')}</Button>
    <Button size="sm" variant="outline" disabled={busy} onPress={setupActions.check}>{t('Check integration')}</Button>
    {setup ? <Stack gap="sm">
      <Text muted size="xs">{t('CLI changes are made on this computer; instruction changes are made in the project.')}</Text>
      <Text muted size="xs">{t('Choose computer and project changes independently.')}</Text>
      <Checkbox label={t('Install or update Flutter CLI')} checked={read(agentSetupCli)} disabled={busy} onChange={(v) => { set(agentSetupPreview, null); set(agentSetupCli, v) }} />
      <Checkbox label={t('Configure AGENTS.md')} checked={read(agentSetupAgents)} disabled={busy} onChange={(v) => { set(agentSetupPreview, null); set(agentSetupAgents, v) }} />
      <Checkbox label={t('Configure CLAUDE.md')} checked={read(agentSetupClaude)} disabled={busy} onChange={(v) => { set(agentSetupPreview, null); set(agentSetupClaude, v) }} />
      <Select label={t('Instruction file location')} value={setup.location} options={[{ value: 'workspace', label: t('Workspace root') }, { value: 'package', label: t('Flutter package') }]} disabled={busy} onChange={(value) => { set(agentSetupPreview, null); set(agentSetup, { ...setup, location: value as 'workspace' | 'package' }) }} />
      {result ? <Stack gap="xs"><Text size="xs">{result.cli ? result.cli.message : t('CLI was not selected.')}</Text>{result.instructions ? <Text size="xs">{t('Instructions')}: {result.instructions.applied.length} {t('applied')}, {result.instructions.rejected.length} {t('rejected')}{result.instructions.refreshRequired.length ? ` · ${t('Preview required again')}` : ''}</Text> : <Text size="xs">{t('Instructions were not selected.')}</Text>}</Stack> : null}
      {preview ? <AgentSetupPreview t={t} preview={preview} apply={setupActions.apply} busy={busy} /> : null}
      <Button size="sm" variant="outline" disabled={busy} onPress={() => setupActions.update(selected)}>{t('Update')}</Button>
      <Button size="sm" variant="outline" disabled={busy} onPress={() => setupActions.remove(selected)}>{t('Remove integration')}</Button>
    </Stack> : null}
    {state?.reasonCode === 'manual_restart_required' ? <Button size="sm" onPress={restart}>{t('Restart')}</Button> : null}
  </Stack></Collapsible>
}
