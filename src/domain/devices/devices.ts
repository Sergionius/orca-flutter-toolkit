import { platformTypeOf } from './platforms.ts'

export type Device = {
  id: string
  name: string
  platform: string
  platformType: string | null
  emulatorId: string | null
}

export const validDeviceId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9._:-]+$/.test(id)

export function parseDevices(stdout: string): Device[] {
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start < 0 || end < start) throw new Error('flutter devices returned no JSON')
  const parsed: unknown = JSON.parse(stdout.slice(start, end + 1))
  if (!Array.isArray(parsed)) throw new Error('flutter devices returned no JSON')
  return parsed
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
    .filter((device) => device.isSupported !== false && validDeviceId(device.id))
    .map((device) => ({
      id: device.id as string,
      name: String(device.name ?? device.id),
      platform: String(device.targetPlatform ?? ''),
      platformType: platformTypeOf(device.targetPlatform),
      emulatorId: typeof device.emulatorId === 'string' ? device.emulatorId : null
    }))
}

export function selectNextDevice<T extends { id: string }>(devices: T[], selectedId: string | null | undefined): T {
  if (devices.length === 0) throw new Error('No devices found. Start an emulator or connect a device.')
  const at = devices.findIndex((device) => device.id === selectedId)
  return devices[(at + 1) % devices.length]
}
