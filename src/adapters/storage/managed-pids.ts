export type ManagedPidStorage = {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

const validPid = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 1
const normalize = (values: unknown): number[] => {
  if (!Array.isArray(values)) return []
  return [...new Set(values.filter(validPid))]
}

export function createManagedPidStore(storage: ManagedPidStorage) {
  let queue = Promise.resolve()
  const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }
  const read = async () => normalize(await storage.get('pids'))

  return {
    async clearStale(killStale: (pids: unknown) => void) {
      await serialized(async () => {
        const pids = await storage.get('pids')
        killStale(pids)
        await storage.set('pids', [])
      })
    },
    add(pid: number | undefined) {
      return this.addPids([pid])
    },
    addPids(values: Array<number | undefined>) {
      return serialized(async () => {
        const current = await read()
        const next = normalize([...current, ...values])
        await storage.set('pids', next)
      })
    },
    remove(pid: number | undefined) {
      return this.removePids([pid])
    },
    removePids(values: Array<number | undefined>) {
      return serialized(async () => {
        const remove = new Set(normalize(values))
        const current = await read()
        await storage.set('pids', current.filter((value) => !remove.has(value)))
      })
    },
    // Kept for callers written against the original adapter; unlike the old implementation,
    // replacement is serialized and validates/deduplicates values.
    replace(pids: Array<number | undefined>) {
      return serialized(async () => { await storage.set('pids', normalize(pids)) })
    }
  }
}
