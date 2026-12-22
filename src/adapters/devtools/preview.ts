import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { spawnUntil, type StartupPorts } from './dtd.ts'

export type PreviewSession = { child: ChildProcessWithoutNullStreams; url: string; root: string }
export type PreviewPorts = StartupPorts

function previewUrl(line: string): string | null {
  try {
    const events = JSON.parse(line)
    for (const event of Array.isArray(events) ? events : [events]) {
      if (event?.event === 'widget_preview.started' && typeof event.params?.url === 'string') return event.params.url
    }
  } catch { /* non-machine output */ }
  return null
}

export async function startPreview(
  flutter: string,
  cwd: string,
  dtdUri: string,
  devToolsUrl: string,
  ports: PreviewPorts = {}
): Promise<PreviewSession> {
  if (ports.cancellation?.cancelled) throw new Error('Widget preview startup cancelled')
  const preview = spawnUntil(
    `${flutter} widget-preview start --machine --web-server --dtd-url ${dtdUri} --devtools-server-address ${devToolsUrl}`,
    { ...ports, cwd }, previewUrl, 'flutter widget-preview', 180_000
  )
  try {
    const url = await preview.found
    // The tooling adapter takes over stopping the process only after startup succeeds.
    return { child: preview.child, url, root: cwd }
  } catch (error) {
    preview.stop()
    throw error
  }
}

export type StartPreview = typeof startPreview
