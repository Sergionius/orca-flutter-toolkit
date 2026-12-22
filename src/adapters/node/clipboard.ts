import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

export async function copyToClipboard(value: string): Promise<void> {
  const platform = process.platform
  const tool: [string, string[]] = platform === 'darwin'
    ? ['pbcopy', []]
    : platform === 'win32'
      ? ['clip', []]
      : ['xclip', ['-selection', 'clipboard']]
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const fail = () => { if (!settled) { settled = true; reject(new Error('Clipboard is unavailable.')) } }
    const child = spawn(tool[0], tool[1], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }) as unknown as ChildProcessWithoutNullStreams
    child.once('error', fail)
    child.stdin.once('error', fail)
    child.once('exit', (code: number | null) => {
      if (settled) return
      settled = true
      code === 0 ? resolve() : reject(new Error('Clipboard is unavailable.'))
    })
    try { child.stdin.end(value) } catch { fail() }
  })
}
