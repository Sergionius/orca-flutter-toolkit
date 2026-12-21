import { set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { fallback, result } from '../state/operations.ts'

export function createCommandActions(rpc: PanelClient, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>, workspaceId: () => string | null) {
  const action = (name: 'flutter.do' | 'flutter.openDevToolsPage', input: { id: string } | { page: string }) => {
    const request = generation()
    set(fallback, null); set(result, null)
    return guarded(async () => {
      const reply = await rpc.request(name, { ...input, workspaceId: workspaceId() } as never, { timeoutMs: 120000 }) as { message?: string; externalUrl?: string }
      if (request !== generation()) return
      if (!reply.externalUrl) return reply.message
      set(fallback, { message: reply.message ?? '', externalUrl: reply.externalUrl })
    })
  }
  return { action, run: (id: string) => action('flutter.do', { id }), openDevTools: (page: string) => action('flutter.openDevToolsPage', { page }) }
}
