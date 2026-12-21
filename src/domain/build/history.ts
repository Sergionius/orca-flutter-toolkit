export type BuildHistoryItem = {
  target: string
  mode: string
  at: number
  state: string
  packageName: string | null
  configuration: string | null
  directory: string | null
}

/** Keeps the newest entry for each package/target/mode combination. */
export function rememberBuild<T extends BuildHistoryItem>(
  history: T[] | null | undefined,
  entry: Partial<T> | null | undefined,
  now: number,
  limit = 10
): T[] {
  if (!entry?.target || !entry?.mode) return history ?? []
  const item = {
    target: entry.target,
    mode: entry.mode,
    at: entry.at ?? now,
    state: entry.state ?? 'success',
    packageName: entry.packageName ?? null,
    configuration: entry.configuration ?? null,
    directory: entry.directory ?? null
  } as T
  return [item, ...(history ?? []).filter((previous) => !(previous.target === item.target && previous.mode === item.mode && previous.packageName === item.packageName))].slice(0, limit)
}
