import type { OrcaAPI } from './src/orca-ambient.ts'
import { createApplication } from './src/composition.ts'
import { createWorkerCommands } from './src/presentation/worker/commands.ts'
import { registerWorkerRequests } from './src/presentation/worker/requests.ts'
import { createStatusBar } from './src/presentation/worker/status-bar.ts'
import { registerEditorSave } from './src/presentation/worker/editor.ts'
import { registerLifecycle } from './src/adapters/node/lifecycle.ts'
import { serveAgent } from './src/adapters/agent/server.ts'
import { TabUnavailable } from './src/adapters/orca/tabs.ts'
import { createSdkSettingsAdapter } from './src/adapters/orca/settings.ts'
import { directoryOf, formatDart } from './src/adapters/flutter/format.ts'
import { dartCommand } from './src/adapters/flutter/sdk.ts'
import { createOrcaAgentEvents } from './src/adapters/orca/agent-events.ts'

export default async function activate(orca: OrcaAPI) {
  const session = createApplication(orca, changed, {
    onWidgetPickerChange: (snapshot) => {
      orca.panels.post('flutter.widgetPicker', snapshot as unknown as Parameters<typeof orca.panels.post>[1])
    },
    onWidgetFeedbackAgentsChange: (snapshot) => {
      orca.panels.post('flutter.widgetFeedback.agents', snapshot as unknown as Parameters<typeof orca.panels.post>[1])
    },
    onLaunch: async (run) => {
      try {
        if (await orca.settings.get('agentBridge') === false || run.done) return
        await serveAgent(run)
      } catch (error) {
        orca.log(`Agent bridge: ${(error as Error).message}`)
      }
    }
  })

  const agentEvents = createOrcaAgentEvents(orca)
  const unsubscribeAgentEvents = agentEvents.subscribe((event) => {
    if (session.agentActivity.accept(event)) changed()
  })

  const statusBar = createStatusBar(orca, session, (snapshot) => {
    orca.panels.post('flutter.state', snapshot as unknown as Parameters<typeof orca.panels.post>[1])
  })
  function changed() {
    statusBar()
  }

  const commands = createWorkerCommands(session, (error): error is TabUnavailable => error instanceof TabUnavailable)
  commands.register(orca)
  registerWorkerRequests(orca, session, commands.actions, commands.panelAction)
  const sdkSettings = createSdkSettingsAdapter(orca)
  const clearEditorTimers = registerEditorSave(orca, session, {
    formatDart,
    directoryOf,
    dartCommand,
    sdkMode: async () => await sdkSettings.sdkMode() ?? 'auto',
    sdkPath: sdkSettings.sdkPath
  })
  registerLifecycle({ dispose: () => {
    unsubscribeAgentEvents()
    agentEvents.dispose()
    clearEditorTimers()
    session.dispose()
  } })

  await session.init()
  orca.events.on('workspace.changed', ({ context }) => session.focus(context?.workspaceId ?? null))
}
