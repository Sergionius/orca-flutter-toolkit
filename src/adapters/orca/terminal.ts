import type { OrcaAPI } from '../../orca-ambient.ts'

export type TerminalRequest = { workspaceId: string; title: string; command: string; enter?: boolean }

export async function openTerminal(orca: OrcaAPI, request: TerminalRequest): Promise<string> {
  const params = { workspaceId: request.workspaceId, title: request.title }
  const { terminalId } = await orca.host.call('terminal.create', request.enter === false ? params : { ...params, command: request.command })
  if (request.enter === false) await orca.host.call('terminal.sendText', { terminalId, text: request.command, enter: false })
  await orca.host.call('terminal.focus', { terminalId })
  return terminalId
}
