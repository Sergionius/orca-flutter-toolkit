export type DeviceToolExecutor = (file: string, args: string[], options?: { timeout?: number; windowsHide?: boolean; maxBuffer?: number }) => Promise<{ stdout: string; stderr?: string }>

export function createDeviceToolsAdapter(execFile: DeviceToolExecutor) {
  return {
    execute: (file: string, args: string[], options?: Parameters<DeviceToolExecutor>[2]) => execFile(file, args, options),
  }
}
