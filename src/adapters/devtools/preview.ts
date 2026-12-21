import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { killTree } from './dtd.ts'
import type { StartCancellation } from '../../application/devtools/ports.ts'

export type PreviewSession = { child: ChildProcessWithoutNullStreams; url: string; root: string }
export type PreviewPorts = {
  spawn?: typeof spawn
  kill?: (pid: number | undefined) => void
  registerPid?: (pid: number | undefined) => void | Promise<void>
  unregisterPid?: (pid: number | undefined) => void | Promise<void>
  cancellation?: StartCancellation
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
  let unsubscribe: (() => void) | undefined
  const stopChild = () => {
    if (terminated) return
    terminated = true
    ;(ports.kill ?? killTree)(child.pid)
  }
  unsubscribe = ports.cancellation?.onCancel(() => {
    stopChild()
  })
  const pid = child.pid
  // Install cleanup before awaiting storage: a process may exit immediately.
  child.once('exit', () => {
    unsubscribe?.()
    unsubscribe = undefined
    terminated = true
    void Promise.resolve(ports.unregisterPid?.(pid)).catch(() => {})
  })
  let failStartup: (error: Error) => void = () => {}
  const urlPromise = new Promise<string>((resolve, reject) => {
    let buffer = ''
    let settled = false
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      callback()
    }
    failStartup = (error) => finish(() => reject(error))
    let timer: ReturnType<typeof setTimeout>
    timer = setTimeout(() => finish(() => reject(new Error('The widget preview did not start in 3 minutes'))), 180_000)
    const cancel = ports.cancellation?.onCancel(() => finish(() => reject(new Error('Widget preview startup cancelled'))))
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1)
        try {
          const events = JSON.parse(line)
          for (const event of Array.isArray(events) ? events : [events]) {
            if (event?.event === 'widget_preview.started' && typeof event.params?.url === 'string') { cancel?.(); finish(() => resolve(event.params.url)); return }
          }
        } catch { /* non-machine output */ }
      }
    })
    child.on('exit', (code) => { cancel?.(); finish(() => reject(new Error(`flutter widget-preview exited with code ${code}`))) })
    child.on('error', (error) => { cancel?.(); finish(() => reject(error)) })
  })
  const url = await (async () => {
    try {
      await ports.registerPid?.(pid)
      return await urlPromise
    } catch (error) {
      failStartup(error instanceof Error ? error : new Error(String(error)))
      await urlPromise.catch(() => {})
      stopChild()
      throw error
    }
  })()
  return { child, url, root: cwd }
}

export type StartPreview = typeof startPreview
