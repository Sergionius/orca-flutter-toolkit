import type { DeviceLike } from './logs.ts'

type GpsPreset = { label: string; latitude: number; longitude: number }

export const GPS_PRESETS: Record<string, GpsPreset> = {
  cupertino: { label: 'Cupertino', latitude: 37.3349, longitude: -122.009 },
  london: { label: 'London', latitude: 51.5074, longitude: -0.1278 }
}

export type LocationPlan = { file: string; args: string[] }

export function locationPlan(device: DeviceLike | null | undefined, preset: string | undefined): LocationPlan {
  const id = device?.id
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(id)) throw new Error('Invalid emulator id.')
  const platformType = typeof device?.platformType === 'string' ? device.platformType : ''
  const ios = /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)
  if (preset === 'clear' && device?.isEmulator === true && platformType === 'ios' && ios) return { file: 'xcrun', args: ['simctl', 'location', id, 'clear'] }
  const location = preset === undefined ? undefined : GPS_PRESETS[preset]
  if (!location) throw new Error('Choose a known GPS preset.')
  const { latitude, longitude } = location
  if (device?.isEmulator === true && platformType === 'android' && /^emulator-[0-9]+$/.test(id)) return { file: 'adb', args: ['-s', id, 'emu', 'geo', 'fix', String(longitude), String(latitude)] }
  if (device?.isEmulator === true && platformType === 'ios' && ios) return { file: 'xcrun', args: ['simctl', 'location', id, 'set', `${latitude},${longitude}`] }
  throw new Error('GPS is only available for the selected Android emulator or iOS Simulator.')
}
