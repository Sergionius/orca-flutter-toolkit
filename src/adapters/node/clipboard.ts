import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

export async function copyToClipboard(value: string): Promise<void> {
  const platform = process.platform
  const tool: [string, string[]] = platform === 'darwin'
    ? ['pbcopy', []]
    : platform === 'win32'
      ? ['clip', []]
      : ['xclip', ['-selection', 'clipboard']]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(tool[0], tool[1], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }) as unknown as ChildProcessWithoutNullStreams
    child.once('error', reject)
    child.once('exit', (code: number | null) => (code === 0 ? resolve() : reject(new Error(`${tool[0]} exited with ${code}`))))
    child.stdin.end(value)
  })
}
