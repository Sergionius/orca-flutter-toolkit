export type LaunchConfig = {
  cwd?: string
  request?: string
  flutterMode?: string
  toolArgs?: string[] | null
  args: string[]
  program?: string
  deviceId?: string
  env?: Record<string, string>
  preCommand?: string
}

export type LaunchKind = { args: string; mode: string }
export type LaunchDevice = { id?: string | null }
export type SdkInvocation = { file: string; prefix: string[] }
export type LaunchPlan = {
  file: string
  argv: string[]
  env: Record<string, string>
  preCommand: string | undefined
  preCwd: string
  mode: string
  deviceId: string | undefined
  device?: string | null
  cwd: string
  attach: boolean
}

export const validDeviceId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9._:-]+$/.test(id)

export function configuredDevice(config: { toolArgs?: unknown; args?: unknown; deviceId?: unknown }): string | null | undefined {
  const args = [...(Array.isArray(config.toolArgs) ? config.toolArgs : []), ...(Array.isArray(config.args) ? config.args : [])]
  const index = args.findIndex((arg) => typeof arg === 'string' && /^(?:--device-id|-d)(?:=|$)/.test(arg))
  return index < 0 ? (config.deviceId as string | null | undefined) : (String(args[index]).split('=')[1] ?? args[index + 1] as string | undefined)
}

export function launchArguments(plan: LaunchPlan): string[] {
  return plan.argv.slice(plan.argv.indexOf('--machine') + 1)
}
