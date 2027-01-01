export type CompareInput = { marker: string } & (
  | { action: 'capture'; runId: string; url?: string; revision?: string }
  | { action: 'read'; revision: string; side: 'design' | 'screen'; offset: number }
  | { action: 'send'; revision: string; agentId: string; differing: number; total: number }
  | { action: 'context' }
)
export type TokenState = 'missing' | 'saved' | 'unavailable'
export type CompareReply = {
  tokenState?: TokenState
  workspaceId: string
  runId: string
  revision?: string
  url?: string
  chunk?: string
  more?: boolean
  accepted?: boolean
  widget?: { name: string; width: number; height: number }
}
