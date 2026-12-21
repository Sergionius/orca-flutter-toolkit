export type ManagedPidStorage = {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

export function createManagedPidStore(storage: ManagedPidStorage) {
  return {
    async clearStale(killStale: (pids: unknown) => void) {
      killStale(await storage.get('pids'))
      await storage.set('pids', [])
    },
    async add(pid: number | undefined) {
      if (pid == null) return
      const current = await storage.get('pids')
      const pids = Array.isArray(current) ? current.filter((value): value is number => typeof value === 'number') : []
      await storage.set('pids', [...pids, pid])
    },
    async replace(pids: Array<number | undefined>) {
      await storage.set('pids', pids.filter((pid): pid is number => pid != null))
    }
  }
}
