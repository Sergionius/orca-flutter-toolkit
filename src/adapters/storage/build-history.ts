import { createHash } from 'node:crypto'
import type { BuildHistoryEntry } from '../../contracts/build.ts'
import type { BuildHistoryPort } from '../../application/build/ports.ts'

type Storage = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }

export function createBuildHistoryStore(storage: Storage): BuildHistoryPort {
  const key = (workspaceId: string) => `buildHistory.${createHash('sha256').update(workspaceId).digest('hex')}`
  return {
    async load(workspaceId) {
      const saved = await storage.get(key(workspaceId))
      if (Array.isArray(saved)) return saved as BuildHistoryEntry[]
      const legacy = await storage.get('buildHistory') as Record<string, BuildHistoryEntry[]> | undefined
      return legacy?.[workspaceId] ?? []
    },
    save(workspaceId, history) {
      return storage.set(key(workspaceId), history)
    }
  }
}
