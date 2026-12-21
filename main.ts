import type { OrcaAPI } from './src/orca-ambient.ts'
import { createApplication } from './src/composition.ts'
import { createWorkerCommands } from './src/presentation/worker/commands.ts'
import { registerWorkerRequests } from './src/presentation/worker/requests.ts'
import { createStatusBar } from './src/presentation/worker/status-bar.ts'
import { registerEditorSave } from './src/presentation/worker/editor.ts'
import { registerLifecycle } from './src/adapters/node/lifecycle.ts'
import { serveAgent } from './src/adapters/agent/server.ts'
import { watchRefreshRequests } from './src/adapters/agent/refresh.ts'

export default async function activate(orca: OrcaAPI) {
  const session = createApplication(orca, changed, { onLaunch: async (run) => {
    try {
      if (await orca.settings.get('agentBridge') === false || run.done) return
      await serveAgent(run)
      if (run.mode === 'debug' && await orca.settings.get('agentRefresh') !== false && !run.done) {
        watchRefreshRequests(run, (error) => orca.log(`Agent refresh: ${(error as Error).message}`))
      }
    } catch (error) {
      orca.log(`Agent bridge: ${(error as Error).message}`)
    }
  } })

  const statusBar = createStatusBar(orca, session, (snapshot) => {
    orca.panels.post('flutter.state', snapshot as unknown as Parameters<typeof orca.panels.post>[1])
  })
  function changed() {
    statusBar()
  }

  const commands = createWorkerCommands(session)
  commands.register(orca)
  registerWorkerRequests(orca, session, commands.actions, commands.panelAction)
  const clearEditorTimers = registerEditorSave(orca, session)
  registerLifecycle({ dispose: () => { clearEditorTimers(); session.dispose() } })

  await session.init()
  orca.events.on('workspace.changed', ({ context }) => session.focus(context?.workspaceId ?? null))
}
