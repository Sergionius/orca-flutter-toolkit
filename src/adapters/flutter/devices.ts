import { parseDevices, type Device } from '../../domain/devices/devices.ts'
import { parseEmulators, type Emulator } from '../../domain/devices/emulators.ts'

type Workspace = { path: string | null; flutter: string; dart: string }
type RunCommand = (command: string, workspace: Workspace) => Promise<{ stdout: string }>
type ExecFile = (file: string, args: string[], options?: { timeout?: number; windowsHide?: boolean }) => Promise<{ stdout: string }>

type EmulatorVerificationOptions = {
  execFile?: ExecFile
  platform?: NodeJS.Platform
}

export function createEmulatorVerifier(options: EmulatorVerificationOptions = {}) {
  const execFile = options.execFile
  const platform = options.platform ?? process.platform
  return async (device: Device, id: string): Promise<boolean> => {
    if (!execFile) return false
    if (device.platformType === 'android' && /^emulator-[0-9]+$/.test(id)) {
      const { stdout } = await execFile('adb', ['-s', id, 'shell', 'getprop', 'ro.kernel.qemu'], { timeout: 5000, windowsHide: true })
      return stdout.trim() === '1'
    }
    if (device.platformType === 'ios' && platform === 'darwin') {
      const { stdout } = await execFile('xcrun', ['simctl', 'list', 'devices', 'booted', '--json'], { timeout: 5000, windowsHide: true })
      const list = JSON.parse(stdout).devices as Record<string, { udid: string; state: string }[]> | undefined
      return Object.values(list ?? {}).some((devices) => Array.isArray(devices) && devices.some((item) => item.udid === id && item.state === 'Booted'))
    }
    return false
  }
}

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
