import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { devices, emulators, project } from '../state/workspace.ts'
import { sanitizeError } from '../state/operations.ts'

type ProjectActionsOptions = {
  generation: () => number
  guarded: (work: () => Promise<string | void | null>) => Promise<void>
  fail: (error: unknown) => void
  openFile?: (file: string) => Promise<void>
}

export function createProjectActions(rpc: PanelClient, options: ProjectActionsOptions) {
  const refreshProject = async (): Promise<void> => {
    const request = options.generation()
    try {
      const platformTypes = [...read(devices), ...read(emulators)]
        .map((device) => device.platformType).filter((type): type is string => Boolean(type))
      const data = await rpc.request('flutter.project', { platformTypes }, { timeoutMs: 30000 })
      if (request === options.generation()) set(project, data)
    } catch (error) {
      if (request === options.generation()) options.fail(error)
    }
  }
  return {
    refreshProject,
    enablePlatform: (platform: string) => options.guarded(async () => (await rpc.request('flutter.enablePlatform', { platform })).message),
    openFile: (file: string) => options.guarded(async () => {
      if (options.openFile) await options.openFile(file)
      else await rpc.request('flutter.openFile', { path: file })
      return null
    }),
    sanitizeError
  }
}

export type ProjectActions = ReturnType<typeof createProjectActions>
