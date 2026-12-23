import { Button, Collapsible, Stack, Text } from 'orca'
import type { AgentIntegrationState } from '../../../contracts/agent.ts'

const labels: Record<string, string> = {
  disabled: 'Disabled', unavailable: 'Unavailable', idle: 'Idle', tracking: 'Running', waiting: 'Waiting for this package’s Flutter session', refreshing: 'Reloading', 'reload complete': 'Reload', 'restart complete': 'Restart', 'manual action required': 'Restart', error: 'Error'
}

export function AgentIntegration({ t, state, refresh, restart }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; state: AgentIntegrationState | null; refresh: () => void; restart: () => void }) {
  const value = state
  return <Collapsible title={t('Agent Integration')}><Stack gap="none">
    <Text size="xs">{t('Automatic refresh')}: {value ? t(value.mode === 'reload' ? 'Reload only' : value.mode === 'off' ? 'Off' : 'Smart') : '—'}</Text>
    <Text size="xs">{t('Observation')}: {value ? t(labels[value.status] ?? value.status) : t('Loading…')}</Text>
    {value?.reason ? <Text tone="warning" size="xs">{value.reason}</Text> : null}
    {value?.lastMessage ? <Text muted size="xs">{value.lastMessage}</Text> : null}
    {value?.agentEvents === 'unavailable' ? <Text tone="warning" size="xs">{t('Agent event permission is unavailable.')}</Text> : null}
    {value?.agentBridge === 'disabled' ? <Text muted size="xs">{t('Agent Bridge is disabled; automatic refresh still works.')}</Text> : null}
    <Button size="sm" variant="outline" onPress={refresh}>{t('Refresh status')}</Button>{value?.status === 'manual action required' ? <Button size="sm" onPress={restart}>{t('Restart')}</Button> : null}
  </Stack></Collapsible>
}
