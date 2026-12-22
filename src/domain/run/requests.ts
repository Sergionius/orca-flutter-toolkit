export type MachineRequest = {
  id: string | number
  method: string
  params: Record<string, unknown>
}

export type RestartResult = { code?: number; message?: string }

export function machineRequest(id: string | number, method: string, appId: string | null, params: Record<string, unknown> = {}): MachineRequest {
  return { id, method, params: { appId, ...params } }
}

export function restartSucceeded(result: RestartResult | undefined): boolean {
  return result?.code === 0
}
