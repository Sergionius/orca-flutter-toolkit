import { execFile } from 'node:child_process'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { sep } from 'node:path'
import { promisify } from 'node:util'
import { isInside } from '../../domain/projects/analysis.ts'
import type { BuildDirectoryPort } from '../../application/build/ports.ts'

const execFileAsync = promisify(execFile)

type Exec = (file: string, args: string[], options: { timeout: number; windowsHide: boolean }) => Promise<{ stdout: string; stderr: string }>
type Options = { platform?: string; exec?: Exec }

export function createBuildArtifactsAdapter(options: Options = {}): BuildDirectoryPort {
  const platform = options.platform ?? process.platform
  const run: Exec = options.exec ?? ((file, args, opts) => execFileAsync(file, args, opts) as Promise<{ stdout: string; stderr: string }>)
  return {
    async open({ workspace, entry }) {
      if (!entry.directory || !isAbsolute(entry.directory)) throw new Error('No verified build directory for this artifact.')
      const root = realpathSync(workspace.path)
      let output: string
      try { output = realpathSync(entry.directory) } catch { throw new Error('The build directory no longer exists.') }
      if (!isInside(root, output) || !existsSync(output) || !statSync(output).isDirectory() || !output.startsWith(root + sep)) {
        throw new Error('The build directory is outside this package or is no longer available.')
      }
      const file = platform === 'darwin' ? 'open' : platform === 'win32' ? 'explorer.exe' : 'xdg-open'
      await run(file, [output], { timeout: 10_000, windowsHide: true })
      return 'Opened build directory.'
    }
  }
}

function isAbsolute(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)
}
