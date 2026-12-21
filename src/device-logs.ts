// A finite native-error snapshot; never start an unattended logcat/log-stream process.
// This is explicitly device-wide (not the Flutter application's log), and never exported to an agent.
export type DeviceLike = { id?: unknown; isEmulator?: unknown; platformType?: unknown }

export type NativeLogPlan = { file: string; args: string[]; source: string }

export function deviceLogPlan(device: DeviceLike | null | undefined): NativeLogPlan {
  const id = device?.id
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]+$/.test(id) || device?.isEmulator !== true) throw new Error('Choose a connected emulator.')
  const platformType = typeof device?.platformType === 'string' ? device.platformType : ''
  if (platformType === 'android' && /^emulator-[0-9]+$/.test(id)) {
    return { file: 'adb', args: ['-s', id, 'logcat', '-d', '-t', '120', '-v', 'brief', '*:E'], source: 'Android device errors' }
  }
  if (platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(id)) {
    return { file: 'xcrun', args: ['simctl', 'spawn', id, 'log', 'show', '--style', 'compact', '--last', '30s', '--predicate', 'process == "Runner" AND messageType == error'], source: 'iOS Simulator Runner errors' }
  }
  throw new Error('Native log snapshots require an Android emulator or iOS Simulator.')
}

// A safety net for accidental links and common credential-shaped strings. Not a guarantee of anonymization:
// display native logs only on demand and never include them in plugin history or agent exports.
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
