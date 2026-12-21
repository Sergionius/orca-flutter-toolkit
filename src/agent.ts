// Compatibility facade. Agent infrastructure lives in adapters/agent.
export { projectRoot, serveAgent, agentCommand } from './adapters/agent/server.ts'
export { requestAgent } from './adapters/agent/client.ts'
export { refreshMode } from './adapters/agent/refresh.ts'
export type { AgentRun } from './adapters/agent/server.ts'
