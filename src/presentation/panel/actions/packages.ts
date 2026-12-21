import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { activePackage } from '../state/workspace.ts'
import { localizations, pub, pubLoading } from '../state/packages.ts'

export function createPackageActions(rpc: PanelClient, workspaceId: () => string | null, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>, fail: (error: unknown) => void) {
  async function loadPackages(): Promise<void> {
    const request = generation(); set(pubLoading, true)
    try {
      const found = await rpc.request('flutter.pubOutdated', {}, { timeoutMs: 120000 })
      if (request !== generation() || found.workspaceId !== workspaceId()) return
      set(pub, found)
    } catch (error) { if (request === generation()) fail(error) }
    finally { if (request === generation()) set(pubLoading, false) }
  }
  const pubAction = (action: 'add' | 'remove' | 'upgrade' | 'major', names: string[], dev = false) => guarded(async () => {
    const reply = await rpc.request('flutter.pub', { action, names, dev }, { timeoutMs: 30000 })
    const message = typeof reply === 'string' ? reply : reply.message
    for (const seconds of [6, 20]) setTimeout(() => { if (read(pub)) void loadPackages() }, seconds * 1000)
    return message
  })
  const loadLocalizations = () => guarded(async () => {
    const request = generation()
    const found = await rpc.request('flutter.localizations', {}, { timeoutMs: 30000 })
    if (request === generation() && found.workspaceId === workspaceId() && found.packageName === read(activePackage)) set(localizations, found)
    return null
  })
  return { loadPackages, pubAction, loadLocalizations }
}
export type PackageActions = ReturnType<typeof createPackageActions>
