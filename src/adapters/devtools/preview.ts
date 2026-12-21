import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { killTree } from './dtd.ts'

export type PreviewSession = { child: ChildProcessWithoutNullStreams; url: string; root: string }
export type PreviewPorts = {
  spawn?: typeof spawn
  kill?: (pid: number | undefined) => void
  registerPid?: (pid: number | undefined) => void | Promise<void>
  unregisterPid?: (pid: number | undefined) => void | Promise<void>
}

export async function startPreview(
  flutter: string,
  cwd: string,
  dtdUri: string,
  devToolsUrl: string,
  ports: PreviewPorts = {}
): Promise<PreviewSession> {
  const child = (ports.spawn ?? spawn)(`${flutter} widget-preview start --machine --web-server --dtd-url ${dtdUri} --devtools-server-address ${devToolsUrl}`, {
    cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']
  }) as unknown as ChildProcessWithoutNullStreams
  let terminated = false
  const stopChild = () => {
    if (terminated) return
    terminated = true
    ;(ports.kill ?? killTree)(child.pid)
  }
  await ports.registerPid?.(child.pid)
  child.once('exit', () => {
    terminated = true
    void ports.unregisterPid?.(child.pid)
  })
  const url = await new Promise<string>((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error('The widget preview did not start in 3 minutes')), 180_000)
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1)
        try {
          const events = JSON.parse(line)
          for (const event of Array.isArray(events) ? events : [events]) {
            if (event?.event === 'widget_preview.started' && typeof event.params?.url === 'string') { clearTimeout(timer); resolve(event.params.url); return }
          }
        } catch { /* non-machine output */ }
      }
    })
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`flutter widget-preview exited with code ${code}`)) })
    child.on('error', reject)
  }).catch((error) => { stopChild(); throw error })
  return { child, url, root: cwd }
}
