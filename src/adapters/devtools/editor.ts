import { pathToFileURL } from 'node:url'
import type { EditorRegistration } from '../../application/devtools/editor.ts'
import type { StartCancellation } from '../../application/devtools/ports.ts'
import type { DtdClientPort } from './dtd.ts'

type EditorToolingSession = { client: DtdClientPort }

export async function registerEditor(session: EditorToolingSession, registration: EditorRegistration, cancellation?: StartCancellation): Promise<void> {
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
  if (cancellation?.cancelled) throw new Error('Editor registration cancelled')
  await Promise.all(methods.map(async ([method, handler, capabilities]) => {
    if (cancellation?.cancelled) throw new Error('Editor registration cancelled')
    await client.registerService('Editor', method, handler as (params: Record<string, unknown>) => unknown, capabilities)
  }))
  if (cancellation?.cancelled || !registration.isCurrent()) throw new Error('Editor registration cancelled')
  await client.setWorkspaceRoots([pathToFileURL(registration.packageRoot).toString()])
  if (cancellation?.cancelled || !registration.isCurrent()) throw new Error('Editor registration cancelled')
}
