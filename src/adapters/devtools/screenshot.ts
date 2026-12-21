import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile) as unknown as (file: string, args: string[], options: { cwd: string; timeout: number }) => Promise<{ stdout: string }>

export async function takeScreenshot(file: string, root: string, deviceId: string): Promise<string> {
  const { stdout } = await execFileAsync(file, [...(file === 'fvm' ? ['flutter'] : []), 'screenshot', '-d', deviceId], { cwd: root, timeout: 30_000 })
  return stdout.trim() || 'Screenshot saved'
}
