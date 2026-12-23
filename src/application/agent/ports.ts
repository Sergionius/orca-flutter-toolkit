export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'
export type AgentOutcome = 'success' | 'cancelled' | 'error' | 'unknown'
export type AgentActivityStatus = AgentState | AgentOutcome

export type AgentActivityEvent = {
  workspaceId: string
  agentId: string
  paneKey: string
  terminalId: string | null
  sessionId: string | null
  state: AgentState
  status: AgentActivityStatus
  outcome: AgentOutcome | null
  receivedAt: number
  stateStartedAt: number | null
}

export type AgentActivitySource = {
  subscribe(listener: (event: AgentActivityEvent) => void): () => void
  list?(workspaceId: string): Promise<AgentActivityEvent[]>
  dispose(): void
}

export type AgentFileSnapshot = ReadonlyMap<string, { readonly size: number; readonly mtimeMs: number; readonly hash: string }>

export type AgentChangeTracker = {
  snapshot(signal?: AbortSignal): Promise<AgentFileSnapshot>
  inspect?(signal?: AbortSignal): Promise<{ snapshot: AgentFileSnapshot; reliable: boolean; diagnostics: readonly string[] }>
  watch(listener: (path: string) => void, signal?: AbortSignal): () => void
}

export type AgentActivity = {
  accept(event: AgentActivityEvent): boolean
  subscribe(listener: (event: AgentActivityEvent) => void): () => void
  current(workspaceId: string): readonly AgentActivityEvent[]
  clear(workspaceId?: string): void
  dispose(): void
}

export type CliNodeStatus = {
  available: boolean
  version: string
  reason?: string
}

export type CliInstallationState = 'absent' | 'installed' | 'manual' | 'outdated' | 'damaged' | 'conflict' | 'node-unavailable' | 'unsupported'

export type CliInstallationStatus = {
  state: CliInstallationState
  version: string | null
  expectedVersion: string
  commandPath: string
  pathCommand: string | null
  pathReady: boolean
  node: CliNodeStatus
  sourceRoot: string
  reason?: string
}

export type CliInstallation = {
  status: CliInstallationStatus
  installed: boolean
  message: string
}

export type CliInstallationPort = {
  inspect(): Promise<CliInstallationStatus>
  install(): Promise<CliInstallation>
  remove(): Promise<CliInstallation>
  version: string
  runtimeFiles: readonly string[]
}

export type CliSetup = {
  status(): Promise<CliInstallationStatus>
  install(): Promise<CliInstallation>
  remove(): Promise<CliInstallation>
}

export type InstructionFile = 'AGENTS.md' | 'CLAUDE.md'
export type InstructionLocation = 'workspace' | 'package'
export type InstructionFileState = 'missing' | 'current' | 'outdated' | 'modified' | 'corrupt'
export type InstructionTarget = {
  workspaceRoot: string
  packageRoot?: string | null
  location?: InstructionLocation
}
export type InstructionSelection = {
  agents: boolean
  claude: boolean
}
export type InstructionFileStatus = {
  file: InstructionFile
  path: string
  state: InstructionFileState
  revision: string
  preview: string
  nextContent: string | null
}
export type InstructionPreview = {
  target: InstructionLocation
  paths: readonly string[]
  files: readonly InstructionFileStatus[]
}
export type InstructionApplyResult = {
  applied: readonly string[]
  rejected: readonly string[]
  refreshRequired: readonly string[]
}
export type InstructionFilesPort = {
  preview(target: InstructionTarget, files: readonly InstructionFile[]): Promise<InstructionPreview>
  apply(preview: InstructionPreview): Promise<InstructionApplyResult>
  remove(target: InstructionTarget, files: readonly InstructionFile[], expected?: InstructionPreview): Promise<InstructionApplyResult>
}
export type InstructionSetup = {
  preview(target: InstructionTarget, selection: InstructionSelection): Promise<InstructionPreview>
  apply(preview: InstructionPreview): Promise<InstructionApplyResult>
  remove(target: InstructionTarget, selection: InstructionSelection, expected?: InstructionPreview): Promise<InstructionApplyResult>
}
