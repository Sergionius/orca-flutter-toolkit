import type { PanelClient } from '../shared/requests.ts'
import type { SdkInfoSnapshot } from '../../../contracts/quality.ts'

export function loadSdkInfo(rpc: PanelClient, generation: () => number, workspaceId: () => string | null, store: (value: SdkInfoSnapshot) => void, fail: (error: unknown) => void): () => void {
  return () => void (async () => {
    const request = generation()
    try {
      const found = await rpc.request('flutter.sdkInfo', {}, { timeoutMs: 90000 })
      if (request === generation() && found.workspaceId === workspaceId()) store(found)
    } catch (error) { if (request === generation()) fail(error) }
  })()
}
