import { defineCheck } from 'orca/testing'

const context = { workspaceId: 'demo', displayName: 'Demo', branch: 'main', terminals: [] }
const running = {
  workspaceId: 'demo', projects: ['.'], packageName: '.', configuration: 'Development', device: { id: 'ios', name: 'iPhone' },
  state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }
}
const events = [
  { event: 'workspace.changed' as const, payload: { context } },
  { event: 'agent.status.changed' as const, payload: { workspaceId: 'demo', workspaceListId: 'demo', paneKey: 'agent', terminalId: 'terminal', sessionId: 'session', state: 'done', receivedAt: 1, mainAgent: { state: 'done', outcome: 'success' } } }
]
const requests = {
  'flutter.context': running,
  'flutter.devices': { ...running, devices: [running.device] },
  'flutter.emulators': { emulators: [] },
  'flutter.launchConfigurations': { workspaceId: 'demo', configurations: [{ name: 'Development' }], selected: 'Development' },
  'flutter.project': { platforms: [], extensions: [] },
  'agent.integration': { workspaceId: 'demo', packageName: '.', mode: 'smart', status: 'idle', reason: null, reasonCode: null, refreshAvailable: true, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: 'available', agentBridge: 'enabled' },
  'agent.setup': { workspaceId: 'demo', packageName: '.', cli: { state: 'absent', version: null, expectedVersion: '1.10.0', pathReady: false, commandPath: '/home/.local/bin/flutter-toolkit', reason: null }, agents: { file: 'AGENTS.md', path: null, state: 'missing', revision: null, preview: null }, claude: { file: 'CLAUDE.md', path: null, state: 'missing', revision: null, preview: null }, location: 'workspace', partial: true }
}
export default defineCheck({
  running: { events, requests },
  other: { events, requests: { 'flutter.context': { workspaceId: 'demo', projects: [], packageName: null, state: 'idle' } } }
})
