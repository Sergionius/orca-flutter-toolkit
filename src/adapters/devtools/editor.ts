import { pathToFileURL } from 'node:url'
import type { EditorRegistration } from '../../application/devtools/editor.ts'
import type { ToolingSession } from './dtd.ts'

export async function registerEditor(session: ToolingSession, registration: EditorRegistration): Promise<void> {
  const { client } = session
  const methods: Array<[string, (params: Record<string, unknown>) => unknown, unknown?]> = [
    ['getDevices', async () => ({ type: 'GetDevicesResult', ...(await registration.devices()) })],
    ['getDebugSessions', () => ({ type: 'GetDebugSessionsResult', ...registration.debugSessions() })],
    ['getActiveLocation', () => ({ type: 'ActiveLocation', ...registration.activeLocation() })],
    ['selectDevice', (params) => registration.selectDevice(params.deviceId)],
    ['enablePlatformType', (params) => registration.enablePlatformType(params.platformType)],
    ['hotReload', () => registration.hotReload()],
    ['hotRestart', () => registration.hotRestart()],
    ['navigateToCode', (params) => registration.navigateToCode(params.uri)],
    ['openDevToolsPage', (params) => registration.openDevToolsPage(params), { supportsForceExternal: true }]
  ]
  await Promise.all(methods.map(([method, handler, capabilities]) => client.registerService('Editor', method, handler as (params: Record<string, unknown>) => unknown, capabilities)))
  await client.setWorkspaceRoots([pathToFileURL(registration.root).toString()])
}
