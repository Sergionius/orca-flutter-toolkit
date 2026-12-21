import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { killTree, startTooling, type ToolingSession } from './dtd.ts'
import { startPreview } from './preview.ts'
import type { PreviewSession, Tooling } from '../../application/devtools/ports.ts'

type Workspace = { id: string; root: string; workspaceRoot: string | null; dart: string }

type ToolingAdapterPorts = {
  registerEditor: (session: ToolingSession, workspace: { id: string; path: string }) => Promise<void>
  addPid: (pid: number | undefined) => void | Promise<void>
  removePid: (pid: number | undefined) => void | Promise<void>
}

export function createToolingAdapter(ports: ToolingAdapterPorts) {
  const start = async (workspace: Workspace): Promise<Tooling> => {
    const session = await startTooling({
      dart: workspace.dart,
      cwd: workspace.root,
      registerPid: ports.addPid,
      unregisterPid: ports.removePid
    })
    try {
      await ports.registerEditor(session, { id: workspace.id, path: workspace.root })
    } catch (error) {
      session.stop()
      throw error
    }
    return {
      workspaceId: workspace.id,
      root: workspace.root,
      workspaceRoot: workspace.workspaceRoot,
      baseUrl: session.baseUrl,
      dtdUri: session.dtd.uri,
      client: session.client,
      stop: session.stop,
      sync: async (deviceId, sessions) => {
        session.client.postEvent('deviceSelected', { deviceId })
        const active = sessions[0] as { vmServiceUri?: string; name?: string } | undefined
        if (active?.vmServiceUri) await session.client.registerVmService?.(active.vmServiceUri, active.name ?? 'Flutter')
      }
    }
  }

  const preview = async (input: {
    workspace: { id: string; path: string; workspaceRoot: string | null; flutter: string }
    tooling: Tooling
    spawn?: typeof spawn
  }): Promise<PreviewSession> => {
    const started = await startPreview(input.workspace.flutter, input.workspace.path, input.tooling.dtdUri, input.tooling.baseUrl, {
      spawn: input.spawn,
      kill: killTree,
      registerPid: ports.addPid,
      unregisterPid: ports.removePid
    })
    let child: ChildProcessWithoutNullStreams | null = started.child
    return {
      url: started.url,
      root: started.root,
      get running() { return child?.exitCode === null && !child.killed },
      stop() {
        if (!child) return
        killTree(child.pid)
        child = null
      }
    }
  }

  return { start, preview }
}
