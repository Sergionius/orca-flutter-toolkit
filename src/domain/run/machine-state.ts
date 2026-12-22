export type MachineState = 'starting' | 'running' | 'reloading' | 'restarting' | 'stopping' | 'idle'

export type MachineMessage = {
  id?: string | number
  error?: unknown
  result?: unknown
  event?: string
  params?: Record<string, unknown>
}

export type MachineEvent =
  | { kind: 'app.start'; appId: string; mode?: string; deviceId?: string; supportsRestart: boolean }
  | { kind: 'app.debugPort'; uri: string | null }
  | { kind: 'app.started' }
  | { kind: 'app.progress'; progress: string }
  | { kind: 'app.log'; text: unknown; error: boolean }
  | { kind: 'app.stop'; error: string }
  | { kind: 'ignore' }

const strip = (value: unknown) => String(value ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:wss?|https?):\/\/\S+/g, '[link]').trim().slice(0, 1000)

export function interpretMachineMessage(message: MachineMessage, appId: string | null): MachineEvent {
  const params = message.params ?? {}
  if (message.id != null || (params.appId && appId && params.appId !== appId)) return { kind: 'ignore' }
  switch (message.event) {
    case 'app.start': return { kind: 'app.start', appId: String(params.appId ?? ''), mode: params.mode as string | undefined, deviceId: params.deviceId as string | undefined, supportsRestart: params.supportsRestart !== false }
    case 'app.debugPort': return { kind: 'app.debugPort', uri: typeof params.wsUri === 'string' ? params.wsUri : null }
    case 'app.started': return { kind: 'app.started' }
    case 'app.progress': return { kind: 'app.progress', progress: params.finished ? '' : strip(params.message) }
    case 'app.log': case 'daemon.logMessage': case 'daemon.log': return { kind: 'app.log', text: params.log ?? params.message, error: params.error === true || params.level === 'error' }
    case 'app.stop': {
      const failure = params.error
      return { kind: 'app.stop', error: strip(typeof failure === 'object' && failure ? (failure as { message?: unknown }).message : failure) }
    }
    default: return { kind: 'ignore' }
  }
}

export function restartState(fullRestart: boolean): MachineState {
  return fullRestart ? 'restarting' : 'reloading'
}

export function completedRestartState(): MachineState { return 'running' }

export function cleanMachineText(value: unknown): string { return strip(value) }
