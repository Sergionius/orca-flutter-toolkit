export type BuildState = 'building' | 'success' | 'failed' | 'cancelled' | 'cancelling'

export type BuildSnapshot = {
  target: string
  mode: string
  state: BuildState
  logs: string[]
  directory: string | null
}

export type BuildHistoryEntry = {
  target: string
  mode: string
  at: number
  state: string
  packageName: string | null
  configuration: string | null
  directory: string | null
}

export type BuildOption = { target: string; modes: string[] }
