import { isInside, relativePath } from '../../domain/projects/analysis.ts'
import { debugSessionPayload, type DebugSessionPayload } from '../../domain/devtools/debug-session.ts'
import type { EditorPorts } from './ports.ts'

export type EditorDevice = {
  id: string
  name: string
  platform?: string
  platformType?: string
  category: string
  emulator: boolean
  ephemeral: boolean
  supported: boolean
}

export type EditorRegistration = {
  workspaceId: string
  root: string
  packageRoot: string
  isCurrent: () => boolean
  toolingIdentity: object
  devices: () => Promise<{ devices: EditorDevice[]; selectedDeviceId?: string }>
  debugSessions: () => { debugSessions: DebugSessionPayload[] }
  activeLocation: () => { selections: [] }
  selectDevice: (deviceId: unknown) => Promise<{ type: 'Success' }>
  enablePlatformType: (platformType: unknown) => Promise<{ type: 'Success' }>
  hotReload: () => Promise<{ type: 'Success' }>
  hotRestart: () => Promise<{ type: 'Success' }>
  navigateToCode: (uri: unknown) => Promise<{ type: 'Success' }>
  openDevToolsPage: (params: unknown) => Promise<{ type: 'Success' }>
}

export type EditorService = {
  registration: (workspace: { id: string; path: string }, isCurrent: () => boolean) => EditorRegistration
}

const ok = { type: 'Success' as const }

export function createEditorService(ports: EditorPorts): EditorService {
  const registration = (workspace: { id: string; path: string }, isCurrent: () => boolean): EditorRegistration => {
    const assertCurrent = () => { if (!isCurrent()) throw new Error('Workspace changed') }
    return {
      workspaceId: workspace.id,
      root: workspace.path,
      packageRoot: workspace.path,
      isCurrent,
      toolingIdentity: isCurrent,
      async devices() {
        assertCurrent()
        const present = new Set(ports.files.directories(workspace.path))
        const hasProject = ports.files.hasPubspec(workspace.path)
        const devices = await ports.devices(workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return {
          devices: devices.map((device) => ({
            ...device,
            category: { android: 'mobile', ios: 'mobile', web: 'web' }[device.platformType ?? ''] ?? 'desktop',
            emulator: /^emulator-|simulator/i.test(device.id) || /gphone|sdk |simulator/i.test(device.name),
            ephemeral: false,
            supported: !hasProject || !device.platformType || present.has(device.platformType)
          })),
          selectedDeviceId: ports.selectedDevice(workspace.id)
        }
      },
      debugSessions: () => {
        assertCurrent()
        return { debugSessions: ports.debugSessions(workspace.id).map(debugSessionPayload) }
      },
      activeLocation: () => { assertCurrent(); return { selections: [] } },
      async selectDevice(deviceId) {
        assertCurrent()
        if (typeof deviceId !== 'string') throw new Error('Invalid device id')
        await ports.selectDevice(deviceId, workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      },
      async enablePlatformType(platformType) {
        assertCurrent()
        if (typeof platformType !== 'string') throw new Error('Invalid platform type')
        await ports.enablePlatform(platformType, workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      },
      async hotReload() {
        assertCurrent()
        await ports.hotReload(workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      },
      async hotRestart() {
        assertCurrent()
        await ports.hotRestart(workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      },
      async navigateToCode(uri) {
        assertCurrent()
        if (typeof uri !== 'string' || !uri.startsWith('file:')) throw new Error('Unsupported URI scheme')
        const file = ports.files.fromFileUri(uri)
        if (!isInside(workspace.path, file)) throw new Error('That file is not in the focused workspace')
        await ports.navigateToCode(file, workspace.id, relativePath(workspace.path, file).replaceAll('\\', '/'))
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      },
      async openDevToolsPage(params) {
        assertCurrent()
        await ports.openDevToolsPage(params, workspace.id, isCurrent)
        if (!isCurrent()) throw new Error('Workspace changed')
        return ok
      }
    }
  }
  return { registration }
}
