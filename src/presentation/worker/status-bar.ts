import type { OrcaAPI } from '../../orca-ambient.ts'
import type { SessionSnapshot } from '../../contracts/session.ts'

const STATES: Record<string, { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }> = {
  idle: { label: 'Idle', tone: 'neutral' },
  stopping: { label: 'Stopping', tone: 'warning' },
  starting: { label: 'Starting', tone: 'warning' },
  running: { label: 'Running', tone: 'success' },
  reloading: { label: 'Reloading', tone: 'warning' },
  restarting: { label: 'Restarting', tone: 'warning' }
}

type StatusSession = { snapshot(): SessionSnapshot }

type StatusParams = { id: string; text?: string; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'; tooltip?: string; visible?: boolean }

export function createStatusBar(orca: OrcaAPI, session: StatusSession, post: (snapshot: SessionSnapshot) => void) {
  const statusItems = new Map<string, string>()
  return () => {
    const snapshot = session.snapshot()
    const { label, tone } = STATES[snapshot.state] ?? { label: snapshot.state, tone: 'neutral' as const }
    const update = (params: StatusParams) => {
      const key = JSON.stringify(params)
      if (statusItems.get(params.id) === key) return
      statusItems.set(params.id, key)
      return orca.host.call('statusBar.update', params).catch((error: unknown) => {
        statusItems.delete(params.id)
        orca.log(String((error as Error)?.message ?? error))
      })
    }
    const visible = snapshot.projects.length > 0
    void update({ id: 'device', visible, text: (snapshot.session?.device as string | undefined) ?? snapshot.device?.name ?? 'No device' })
    void update({ id: 'state', visible, text: `Flutter: ${label}`, tone })
    post(snapshot)
  }
}
