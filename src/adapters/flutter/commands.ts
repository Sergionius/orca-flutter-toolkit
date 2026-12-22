import { exec } from 'node:child_process'
import { promisify } from 'node:util'

const execAsync = promisify(exec)

export type CommandWorkspace = { path: string | null; flutter: string; dart: string }
export type CommandExecution = { stdout: string; stderr: string }
export type CommandExecutor = (command: string, cwd: string, timeout: number) => Promise<CommandExecution>

export function createFlutterCommands(execute: CommandExecutor = async (command, cwd, timeout) => {
  const result = await execAsync(command, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
  return { stdout: result.stdout, stderr: result.stderr }
}) {
  async function project(command: string, workspace: CommandWorkspace, timeout = 60_000) {
    if (!workspace.path) throw new Error('This needs a local workspace')
    return execute(command, workspace.path, timeout)
  }
  async function flutter(workspace: CommandWorkspace, args: string[], timeout = 60_000) {
    return project(`${workspace.flutter} ${args.join(' ')}`, workspace, timeout)
  }
  async function dart(workspace: CommandWorkspace, args: string[], timeout = 60_000) {
    return project(`${workspace.dart} ${args.join(' ')}`, workspace, timeout)
  }
  return { project, flutter, dart }
}

export const currentPlatform = process.platform
