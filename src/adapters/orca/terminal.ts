import type { OrcaAPI } from '../../orca-ambient.ts'
import { shellQuote } from '../../domain/configuration/document.ts'

export type TerminalRequest = { workspaceId: string; title: string; command: string; enter?: boolean }

export async function openTerminal(orca: OrcaAPI, request: TerminalRequest): Promise<string> {
  const params = { workspaceId: request.workspaceId, title: request.title }
  const { terminalId } = await orca.host.call('terminal.create', request.enter === false ? params : { ...params, command: request.command })
  if (request.enter === false) await orca.host.call('terminal.sendText', { terminalId, text: request.command, enter: false })
  await orca.host.call('terminal.focus', { terminalId })
  return terminalId
}

export type WorkspaceCommandRequest = {
  workspaceId: string
  workspaceRoot: string | null
  path: string | null
  title: string
  tool: string
  args: string
  enter?: boolean
}

export function workspaceCommand(request: WorkspaceCommandRequest): string {
  const cd = request.path && request.path !== request.workspaceRoot ? `cd ${shellQuote(request.path)} && ` : ''
  return `${cd}${request.tool} ${request.args}`
}

export async function openWorkspaceCommand(orca: OrcaAPI, request: WorkspaceCommandRequest): Promise<string> {
  return openTerminal(orca, {
    workspaceId: request.workspaceId,
    title: request.title,
    command: workspaceCommand(request),
    enter: request.enter
  })
}
