import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { killTree, startTooling, type StartTooling, type ToolingSession } from './dtd.ts'
import { startPreview, type StartPreview } from './preview.ts'
import { registerEditor } from './editor.ts'
import type { EditorRegistration } from '../../application/devtools/editor.ts'
import { debugSessionPayload, debugSessionTransition, type DebugSession } from '../../domain/devtools/debug-session.ts'
import type { PreviewSession, StartCancellation, Tooling } from '../../application/devtools/ports.ts'

type Workspace = { id: string; root: string; workspaceRoot: string | null; dart: string }

export type ToolingAdapterPorts = {
  editor: (workspace: { id: string; path: string }, isCurrent: () => boolean) => EditorRegistration
  addPid: (pid: number | undefined) => void | Promise<void>
  removePid: (pid: number | undefined) => void | Promise<void>
  startTooling?: StartTooling
  startPreview?: StartPreview
  killPreview?: (pid: number | undefined) => void
}

export function createToolingAdapter(ports: ToolingAdapterPorts) {
  const start = async (workspace: Workspace, cancellation: StartCancellation): Promise<Tooling> => {
    const session = await (ports.startTooling ?? startTooling)({
      dart: workspace.dart,
      cwd: workspace.root,
      registerPid: ports.addPid,
      unregisterPid: ports.removePid,
      cancellation
    })
    let stopped = false
    const isCurrent = () => !cancellation.cancelled && !stopped
    const stop = () => {
      if (stopped) return
      stopped = true
      session.stop()
    }
    let unsubscribe: (() => void) | undefined
    try {
      if (cancellation.cancelled) throw new Error('DevTools startup cancelled')
      const cancelled = new Promise<never>((_, reject) => {
        unsubscribe = cancellation.onCancel(() => reject(new Error('Editor registration cancelled')))
      })
      await Promise.race([
        registerEditor(session, ports.editor({ id: workspace.id, path: workspace.root }, isCurrent), cancellation),
        cancelled
      ])
      if (cancellation.cancelled) throw new Error('DevTools startup cancelled')
    } catch (error) {
      stop()
      throw error
    } finally {
      unsubscribe?.()
    }
    let registeredVmUri: string | undefined
    return {
      workspaceId: workspace.id,
      root: workspace.root,
      workspaceRoot: workspace.workspaceRoot,
      baseUrl: session.baseUrl,
      dtdUri: session.dtd.uri,
      client: session.client,
      stop,
      async sync(deviceId, sessions, previous, stillCurrent) {
        const current = () => isCurrent() && (stillCurrent?.() ?? true)
        if (!current()) return
        const active = sessions[0]
        const newUri = active?.vmServiceUriSource
        if (registeredVmUri !== newUri) {
          if (registeredVmUri) {
            await session.client.unregisterVmService(registeredVmUri)
            if (!current()) return
            registeredVmUri = undefined
          }
          if (newUri) {
            await session.client.registerVmService(newUri, active.name)
            if (!current()) return
            registeredVmUri = newUri
          }
        }
        session.client.postEvent('deviceSelected', { deviceId })
        const event = debugSessionTransition(previous, active)
        if (event?.kind === 'debugSessionStarted' || event?.kind === 'debugSessionChanged') {
          session.client.postEvent(event.kind, { debugSession: debugSessionPayload(event.debugSession) })
        } else if (event) {
          session.client.postEvent(event.kind, { debugSessionId: event.debugSessionId })
        }
      }
    }
  }

  const preview = async (input: {
    workspace: { id: string; path: string; workspaceRoot: string | null; flutter: string }
    tooling: Tooling
    cancellation: StartCancellation
    spawn?: typeof spawn
  }): Promise<PreviewSession> => {
    const started = await (ports.startPreview ?? startPreview)(input.workspace.flutter, input.workspace.path, input.tooling.dtdUri, input.tooling.baseUrl, {
      spawn: input.spawn,
      kill: killTree,
      registerPid: ports.addPid,
      unregisterPid: ports.removePid,
      cancellation: input.cancellation
    })
    let child: ChildProcessWithoutNullStreams | null = started.child
    let stopped = false
    child.once('exit', () => { child = null; stopped = true })
    return {
      url: started.url,
      root: started.root,
      get running() { return child?.exitCode === null && !child.killed },
      stop() {
        if (stopped) return
        stopped = true
        const current = child
        child = null
        if (current && current.exitCode === null && !current.killed) (ports.killPreview ?? killTree)(current.pid)
      }
    }
  }

  return { start, preview }
}
