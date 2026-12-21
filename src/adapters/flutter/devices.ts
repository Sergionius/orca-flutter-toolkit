import { parseDevices, type Device } from '../../domain/devices/devices.ts'
import { parseEmulators, type Emulator } from '../../domain/devices/emulators.ts'

type Workspace = { path: string | null; flutter: string; dart: string }
type RunCommand = (command: string, workspace: Workspace) => Promise<{ stdout: string }>

export function createFlutterDevicesAdapter(run: RunCommand, override?: (workspace: Workspace) => unknown) {
  return {
    async list(workspace: Workspace): Promise<Device[]> {
      if (override) return override(workspace) as Device[]
      return parseDevices((await run(`${workspace.flutter} devices --machine`, workspace)).stdout)
    },
    async emulators(workspace: Workspace): Promise<Emulator[]> {
      return parseEmulators((await run(`${workspace.flutter} emulators`, workspace)).stdout)
    }
  }
}
