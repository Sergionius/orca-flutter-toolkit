import { read } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { configuration, configs, devices, project, selected } from '../state/workspace.ts'
import { mode, session } from '../state/session.ts'

export function runTarget(t: (text: string) => string, act: (id: string) => void) {
  const configsList = read(configs)
  const config = configsList.find((c) => c.name === read(configuration))
  const list = read(devices).filter((d) => !read(project).platforms.includes(d.platformType ?? ''))
  const current = read(session)
  const preferred = config?.deviceId ?? read(selected)
  const target = list.some((d) => d.id === preferred) ? preferred : null
  const runMode = current?.mode || read(mode) || config?.flutterMode || 'debug'
  const choices = list.map((d) => ({ value: d.id, label: d.name }))
  const needsDevice = !current && !target
  const start = () => act(runMode === 'profile' ? 'runProfile' : runMode === 'release' ? 'runRelease' : read(mode) ? 'runDebug' : 'run')
  return { config, configsList, choices, target, runMode, needsDevice, start, t }
}

export function createRunActions(rpc: PanelClient, workspaceId: () => string | null, guarded: (work: () => Promise<string | void | null>) => Promise<void>, refreshConfigurations?: () => void, refreshDevices?: () => void) {
  return {
    pickConfiguration: (name: string) => guarded(async () => {
      const message = (await rpc.request('flutter.selectConfiguration', { name, workspaceId: workspaceId() }, { timeoutMs: 30000 })).message
      refreshConfigurations?.(); return message
    }),
    pickDevice: (id: string) => guarded(async () => {
      const message = (await rpc.request('flutter.selectDevice', { id, workspaceId: workspaceId() }, { timeoutMs: 60000 })).message
      refreshDevices?.(); return message
    }),
    run: (id: string) => guarded(async () => { await rpc.request('flutter.do', { id, workspaceId: workspaceId() }); return null })
  }
}

export type RunActions = ReturnType<typeof createRunActions>
