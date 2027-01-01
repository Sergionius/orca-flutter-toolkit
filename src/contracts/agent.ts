export type AgentAutoRefreshMode = 'off' | 'reload' | 'smart'
export type AgentIntegrationStatus = 'disabled' | 'unavailable' | 'idle' | 'tracking' | 'waiting' | 'refreshing' | 'reload complete' | 'restart complete' | 'manual action required' | 'error'
export type AgentIntegrationReason = 'no_workspace' | 'no_debug_session' | 'unsupported_session' | 'disabled' | 'agent_events_unavailable' | 'waiting_for_agent' | 'manual_restart_required' | 'native_rebuild_required' | 'file_state_unreliable' | 'agent_failed' | 'session_ended' | 'already_applied' | 'refresh_failed' | null

export type AgentIntegrationState = {
  workspaceId: string | null
  packageName: string | null
  mode: AgentAutoRefreshMode
  status: AgentIntegrationStatus
  reason: string | null
  reasonCode: AgentIntegrationReason
  refreshAvailable: boolean
  refreshExpected: boolean
  currentOperation: 'reload' | 'restart' | null
  lastOperation: 'reload' | 'restart' | 'native rebuild' | null
  lastMessage: string | null
  agentEvents: 'available' | 'unavailable'
  agentBridge: 'enabled' | 'disabled' | 'unavailable'
  features?: Record<'agentAutoVerification' | 'agentScreenshots' | 'agentErrorDetection' | 'agentAutomaticErrorFeedback' | 'agentNetworkInspector' | 'agentWidgetVisualFeedback', boolean>
}

export type AgentRefreshRequest = {
  version: 1
  operation: 'refresh'
  mode: 'reload' | 'restart'
  paths: string[]
  fileVersion: string
}

export type AgentInstructionFile = 'AGENTS.md' | 'CLAUDE.md'
export type AgentInstructionLocation = 'workspace' | 'package'
export type AgentInstructionSelection = {
  agents: boolean
  claude: boolean
}
export type AgentInstructionStatus = {
  file: AgentInstructionFile
  path: string
  state: 'missing' | 'current' | 'outdated' | 'modified' | 'corrupt'
  revision: string
  preview: string
  nextContent: string | null
}
export type AgentInstructionPreview = {
  target: AgentInstructionLocation
  paths: string[]
  files: AgentInstructionStatus[]
}

export type AgentSetupRequest = {
  remove?: boolean
  cli: boolean
  agents: boolean
  claude: boolean
  location: AgentInstructionLocation
}
export type AgentSetupCheckInput = { workspaceId?: string | null; packageName?: string | null }
export type AgentSetupApplyInput = AgentSetupCheckInput & { previewId: string }
export type AgentSetupInstructionState = {
  file: AgentInstructionFile
  path: string | null
  state: AgentInstructionStatus['state'] | 'not selected'
  revision: string | null
  preview: string | null
}
export type AgentSetupState = {
  workspaceId: string
  packageName: string | null
  cli: {
    state: string
    version: string | null
    expectedVersion: string
    pathReady: boolean
    commandPath: string
    reason: string | null
  }
  agents: AgentSetupInstructionState
  claude: AgentSetupInstructionState
  location: AgentInstructionLocation
  partial: boolean
}
export type AgentSetupPreview = {
  id: string
  workspaceId: string
  packageName: string | null
  request: AgentSetupRequest
  cli: {
    state: string
    version: string | null
    expectedVersion: string
    commandPath: string
    pathReady: boolean
    reason?: string
  } | null
  instruction: AgentInstructionPreview | null
}
export type AgentSetupOperationResult = {
  workspaceId: string
  packageName: string | null
  cli: { message: string; installed: boolean; state: string } | null
  instructions: { applied: readonly string[]; rejected: readonly string[]; refreshRequired: readonly string[] } | null
}
