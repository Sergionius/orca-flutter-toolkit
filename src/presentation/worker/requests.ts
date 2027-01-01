import type { OrcaAPI } from '../../orca-ambient.ts'
import { type CommandInput, type CommandOutput, type PanelCommandName } from '../../contracts/commands.ts'
import { assertCommandInput, assertCommandOutput } from '../shared/command-validation.ts'

export { assertCommandInput, assertCommandOutput } from '../shared/command-validation.ts'

/** Registers the worker's RPC surface at the host boundary. */
export function registerWorkerRequests(
  orca: OrcaAPI,
  session: any,
  actions: Record<string, () => unknown>,
  panelAction: (action: () => unknown) => Promise<{ message: string | null; externalUrl?: string }>
) {
  const panelHandle = <K extends PanelCommandName>(name: K, handler: (input: CommandInput<K>) => CommandOutput<K> | Promise<CommandOutput<K>>) => {
    orca.panels.handle(name, async (input) => {
      assertCommandInput(name, input)
      const output = await handler(input)
      assertCommandOutput(name, output)
      return output
    })
  }

  panelHandle('flutter.do', async (input) => {
    const { id, workspaceId } = (input ?? {}) as { id?: string; workspaceId?: string }
    if (workspaceId && session.snapshot().workspaceId !== workspaceId) throw new Error('Workspace changed. Try again.')
    if (id === 'runDebug') return panelAction(() => session.startRun('runDebug'))
    if (!id || !Object.hasOwn(actions, id)) throw new Error(`Unknown Flutter command: ${String(id)}`)
    return panelAction(actions[id])
  })
  panelHandle('flutter.build', (input) => session.startBuild(input))
  panelHandle('flutter.cancelBuild', (input) => session.cancelBuild(input?.workspaceId))
  panelHandle('flutter.buildOptions', () => session.buildOptions())
  panelHandle('flutter.openBuildDirectory', (input) => session.openBuildDirectory(input))
  panelHandle('flutter.localizations', () => session.localizations())
  panelHandle('flutter.releaseChecks', (input) => session.releaseChecks(input?.target, input?.workspaceId))
  panelHandle('flutter.tests', () => session.tests())
  panelHandle('flutter.startTests', (input) => session.startTests(input))
  panelHandle('flutter.cancelTests', (input) => session.cancelTests(input?.workspaceId))
  panelHandle('flutter.pubOutdated', () => session.pubOutdated())
  panelHandle('flutter.pub', (input) => {
    const { action, ...rest } = input ?? {}
    return session.pub(action, rest)
  })
  panelHandle('flutter.context', (input) => session.context(input?.rescan === true))
  panelHandle('flutter.selectPackage', (input) => session.selectPackage(input?.name, input?.workspaceId))
  panelHandle('flutter.devices', async () => ({ devices: await session.devices(), ...session.snapshot() }))
  panelHandle('flutter.launchConfigurations', () => session.launchConfigurations())
  panelHandle('flutter.selectConfiguration', async (input) => ({ message: await session.selectConfiguration(input?.name, input?.workspaceId) }))
  panelHandle('flutter.writeLaunchConfiguration', (input) => session.writeLaunchConfiguration(input))
  panelHandle('flutter.selectDevice', async (input) => ({ message: await session.selectDevice(input?.id, input?.workspaceId) }))
  panelHandle('flutter.emulators', async () => ({ emulators: await session.emulators() }))
  panelHandle('flutter.androidImages', () => session.androidImages())
  panelHandle('flutter.prepareAvd', (input) => session.prepareAvd(input))
  panelHandle('flutter.launchEmulator', async (input) => ({ message: await session.launchEmulator(input?.id) }))
  panelHandle('flutter.setGps', async (input) => ({ message: await session.setGps(input) }))
  panelHandle('flutter.deviceLogs', (input) => session.deviceLogs(input))
  panelHandle('flutter.compare.open', input => session.compare.open(input.workspaceId))
  panelHandle('flutter.compare', input => session.compare.request(input))
  panelHandle('flutter.diagnostic.send', input => session.sendDiagnostic(input))
  panelHandle('flutter.widgetTree', () => session.widgetTree())
  panelHandle('flutter.widgetPicker.start', (input) => session.startWidgetPicker(input))
  panelHandle('flutter.widgetPicker.cancel', (input) => session.cancelWidgetPicker(input))
  panelHandle('flutter.widgetPicker.state', (input) => session.widgetPickerState(input))
  panelHandle('flutter.widgetFeedback.copy', async (input) => { await session.copyWidgetFeedback(input); return { message: 'Feedback copied.' } })
  panelHandle('flutter.widgetFeedback.send', async (input) => {
    const result = await session.sendWidgetFeedback(input)
    if (!result.accepted) throw new Error('The terminal did not accept the feedback.')
    return { message: 'Feedback accepted by the terminal.' }
  })
  panelHandle('flutter.widgetFeedback.agents', (input) => session.widgetFeedbackAgents(input.workspaceId))
  panelHandle('flutter.startLogStream', (input) => session.startLogStream(input))
  panelHandle('flutter.stopLogStream', (input) => session.stopLogStream(input?.workspaceId))
  panelHandle('flutter.sdkInfo', () => session.sdkInfo())
  panelHandle('flutter.openDevToolsPage', (input) => panelAction(() => session.openDevToolsPage({ page: input?.page })))
  panelHandle('flutter.project', (input) => session.project(input?.platformTypes))
  panelHandle('flutter.enablePlatform', async (input) => ({ message: await session.enablePlatform(input?.platform) }))
  panelHandle('flutter.analyze', () => session.analyze())
  panelHandle('flutter.openFile', async (input) => ({ message: await session.openFile(input?.path) }))
  panelHandle('flutter.openLogEditor', async (input) => { await session.openLogEditor(input); return { message: null } })
  panelHandle('flutter.logEditorContext', (input) => session.logEditorContext(input.marker))
  panelHandle('flutter.runLogs', (input) => session.runLogs(input))
  panelHandle('flutter.clearRunLogs', (input) => session.clearRunLogs(input))
  panelHandle('flutter.copyRunLogs', async (input) => { await session.copyRunLogs(input); return { message: 'Logs copied.' } })
  panelHandle('agent.integration', (input) => session.agentIntegration(input?.workspaceId ?? null, input?.packageName ?? null))
  panelHandle('agent.refreshMode', (input) => session.setAgentRefreshMode(input.mode, input.workspaceId ?? null))
  panelHandle('agent.setup', (input) => session.agentSetup.state(input))
  panelHandle('agent.setup.prepare', (input) => session.agentSetup.prepare(input))
  panelHandle('agent.setup.apply', (input) => session.agentSetup.apply(input))
  panelHandle('agent.setup.check', (input) => session.agentSetup.check(input))
  panelHandle('agent.setup.update', (input) => session.agentSetup.update(input))
  panelHandle('agent.setup.remove', (input) => session.agentSetup.remove(input))
}
