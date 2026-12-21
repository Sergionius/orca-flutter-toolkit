import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
export async function openXcode(target: string): Promise<void> { await execFileAsync('open', [target]) }
export async function openAndroidStudio(dir: string, android: string, platform: string): Promise<void> {
  if (platform === 'darwin') { await execFileAsync('open', ['-a', dirname(dir), android]); return }
  const studio = join(dir, 'bin', platform === 'win32' ? 'studio64.exe' : 'studio.sh')
  if (!existsSync(studio)) throw new Error(`Android Studio not found at ${studio}`)
  const child = spawn(studio, [android], { detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()
}
