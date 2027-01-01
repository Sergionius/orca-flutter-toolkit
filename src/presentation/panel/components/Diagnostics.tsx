import { atom, Button, plugin, read, Select, set, Stack, Text } from 'orca'
import { diagnostics, session } from '../state/session.ts'
import { activePackage, workspace } from '../state/workspace.ts'
import { settings } from '../state/settings.ts'
import { createPanelClient } from '../shared/requests.ts'
import { reportError, reportSuccess } from '../shared/feedback.ts'

const rpc = createPanelClient(plugin)
const choice = atom<{ run: string; error: number; agents: {value:string; label:string}[]; agent: string } | null>(null)
const sending = atom(false)
export function Diagnostics({t}: {t:(text:string)=>string}) {
  const data = read(diagnostics), workspaceId = workspace.get(), packageName = read(activePackage)
  if (!workspaceId || !data?.count || !read(session) || read(settings)?.agentErrorDetection === false) return null
  const runId = data.historyId
  const row = read(choice)
  const picked = row?.run === runId && data.items.some(x => x.firstId === row.error) ? row : null
  async function choose(firstId:number) {
    if (!workspaceId) return
    const result = await rpc.request('flutter.widgetFeedback.agents',{workspaceId})
    if (workspaceId !== workspace.get() || runId !== read(diagnostics)?.historyId) return
    const agents = result.agents.filter(a => a.canSend).map(a => ({value:a.id,label:a.label}))
    set(choice,{run:runId,error:firstId,agents,agent:agents.length === 1 ? agents[0].value : ''})
  }
  async function send() {
    if (!picked?.agent || !workspaceId || read(sending)) return
    set(sending,true)
    try {
      await rpc.request('flutter.diagnostic.send',{workspaceId,packageName,runId,firstId:picked.error,agentId:picked.agent})
      set(choice,null); reportSuccess(t('Feedback accepted by the terminal.'))
    } finally { set(sending,false) }
  }
  return <Stack gap="xs">
    <Text tone="danger">{t('Errors after refresh')}: {data.count}</Text>
    {data.feedback ? <Text size="xs">{t('Sent to')}: {data.feedback.agentLabel}</Text> : null}
    {data.items.map(item => <Button key={item.firstId} size="sm" variant="outline" onPress={() => void choose(item.firstId).catch(reportError)}>{item.message.slice(0,80)} ×{item.count}</Button>)}
    {picked ? picked.agents.length ? <Stack gap="xs">
      <Select label={t('AI agent')} value={picked.agent} options={[{value:'',label:t('Select an agent')},...picked.agents]} onChange={agent => set(choice,{...picked,agent})}/>
      <Button size="sm" disabled={!picked.agent || read(sending)} onPress={() => void send().catch(reportError)}>{t('Send to Agent')}</Button>
    </Stack> : <Text muted>{t('The selected AI agent is no longer available.')}</Text> : null}
  </Stack>
}
