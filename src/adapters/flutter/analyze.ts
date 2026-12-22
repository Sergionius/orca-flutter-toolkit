import { exec } from 'node:child_process'
import { promisify } from 'node:util'

const execAsync = promisify(exec)
export async function analyzeDart(dart: string, cwd: string, timeout = 120_000): Promise<string> {
  try { return (await execAsync(`${dart} analyze --format=machine`, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })).stdout }
  catch (error) {
    const output = error as { stdout?: string }
    if (typeof output.stdout === 'string' && output.stdout !== '') return output.stdout
    throw error
  }
}
