import { read, set } from 'orca'
import type { PanelClient } from '../shared/requests.ts'
import { activePackage } from '../state/workspace.ts'
import { coverageWanted, testDevice, testExpanded, testFiles, tests } from '../state/testing.ts'

export function createTestingActions(rpc: PanelClient, workspaceId: () => string | null, generation: () => number, guarded: (work: () => Promise<string | void | null>) => Promise<void>, fail: (error: unknown) => void) {
  async function refreshTests(): Promise<void> {
    const request = generation()
    try {
      const found = await rpc.request('flutter.tests', {}, { timeoutMs: 30000 })
      if (request !== generation() || found.workspaceId !== workspaceId()) return
      set(testFiles, found.files); if (found.run) set(tests, found.run)
    } catch (error) { if (request === generation()) fail(error) }
  }
  const startTests = (scope: { files?: string[] | null } & Record<string, unknown>) => guarded(async () => {
    const device = scope.files?.some((file) => file.startsWith('integration_test/')) ? read(testDevice) : ''
    set(testExpanded, [])
    await rpc.request('flutter.startTests', { workspaceId: workspaceId(), packageName: read(activePackage), scope, coverage: read(coverageWanted), device: device || null }, { timeoutMs: 60000 })
    return null
  })
  return {
    refreshTests,
    startTests,
    cancelTests: () => guarded(async () => { await rpc.request('flutter.cancelTests', { workspaceId: workspaceId() }, { timeoutMs: 30000 }); return null })
  }
}
export type TestingActions = ReturnType<typeof createTestingActions>
