export type DeviceLike = { id?: unknown; isEmulator?: unknown; platformType?: unknown }

export type NativeLogPlan = { file: string; args: string[]; source: string }

export const MAX_STREAM_LINES = 500

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9._:-]+$/.test(id)
const androidId = (id: string) => /^emulator-[0-9]+$/.test(id)
const iosId = (id: string) => /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)

export function deviceLogPlan(device: DeviceLike | null | undefined): NativeLogPlan {
  const id = device?.id
  if (!validId(id) || device?.isEmulator !== true) throw new Error('Choose a connected emulator.')
  const platformType = typeof device.platformType === 'string' ? device.platformType : ''
  if (platformType === 'android' && androidId(id)) return { file: 'adb', args: ['-s', id, 'logcat', '-d', '-t', '120', '-v', 'brief', '*:E'], source: 'Android device errors' }
  if (platformType === 'ios' && iosId(id)) return { file: 'xcrun', args: ['simctl', 'spawn', id, 'log', 'show', '--style', 'compact', '--last', '30s', '--predicate', 'process == "Runner" AND messageType == error'], source: 'iOS Simulator Runner errors' }
  throw new Error('Native log snapshots require an Android emulator or iOS Simulator.')
}

export function logStreamPlan(device: DeviceLike | null | undefined): NativeLogPlan {
  const id = device?.id
  if (!validId(id) || device?.isEmulator !== true) throw new Error('Choose a connected emulator.')
  const platformType = typeof device.platformType === 'string' ? device.platformType : ''
  if (platformType === 'android' && androidId(id)) return { file: 'adb', args: ['-s', id, 'logcat', '-T', '1', '-v', 'brief', '*:E'], source: 'Android device errors' }
  if (platformType === 'ios' && iosId(id)) return { file: 'xcrun', args: ['simctl', 'spawn', id, 'log', 'stream', '--style', 'compact', '--predicate', 'process == "Runner" AND messageType == error'], source: 'iOS Simulator Runner errors' }
  throw new Error('Native log streams require an Android emulator or iOS Simulator.')
}

export function redactLine(text: unknown): string {
  return String(text ?? '')
    .replace(/(?:https?|wss?):\/\/\S+/gi, '[link]')
    .replace(/\bAuthorization\s*[:=]\s*Bearer\s+[^\s"',}]+/gi, 'Authorization: [redacted]')
    .replace(/\bBearer\s+[^\s"',}]+/gi, 'Bearer [redacted]')
    .replace(/(["']?(?:authorization|(?:x[-_])?api[-_]?key|(?:access|refresh)[-_]?token|token|password|secret)["']?\s*[=:]\s*["']?)[^\s"',}]+/gi, '$1[redacted]')
    .slice(0, 360)
}

export function nativeLogLines(stdout: unknown): string[] {
  return String(stdout ?? '').split(/\r?\n/).filter(Boolean).slice(-120).map(redactLine).filter(Boolean)
}
