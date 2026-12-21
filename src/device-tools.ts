// @ts-nocheck
// Location changes are explicit, emulator-only actions. The worker must re-check the live device
// before executing this plan; a cached device list cannot establish that a device is simulated.
export const GPS_PRESETS = {
  cupertino: { label: 'Cupertino', latitude: 37.3349, longitude: -122.009 },
  london: { label: 'London', latitude: 51.5074, longitude: -0.1278 }
}

export function locationPlan(device, preset) {
  const id = device?.id
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(id)) throw new Error('Invalid emulator id.')
  if (preset === 'clear' && device.isEmulator === true && device.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)) {
    return { file: 'xcrun', args: ['simctl', 'location', id, 'clear'] }
  }
  const location = GPS_PRESETS[preset]
  if (!location) throw new Error('Choose a known GPS preset.')
  const { latitude, longitude } = location
  if (device.isEmulator === true && device.platformType === 'android' && /^emulator-[0-9]+$/.test(id)) {
    return { file: 'adb', args: ['-s', id, 'emu', 'geo', 'fix', String(longitude), String(latitude)] }
  }
  if (device.isEmulator === true && device.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)) {
    return { file: 'xcrun', args: ['simctl', 'location', id, 'set', `${latitude},${longitude}`] }
  }
  throw new Error('GPS is only available for the selected Android emulator or iOS Simulator.')
}
