export type LifecycleDependencies = {
  recover(): Promise<void>
  initialize(): Promise<void>
  dispose: readonly (() => void)[]
}

export type ApplicationLifecycle = {
  init(): Promise<void>
  dispose(): void
}

/** Coordinates the worker-owned startup and shutdown order without owning feature state. */
export function createApplicationLifecycle(dependencies: LifecycleDependencies): ApplicationLifecycle {
  let initialized = false
  let initializing: Promise<void> | null = null
  let disposed = false

  const init = async (): Promise<void> => {
    if (disposed || initialized) return
    if (initializing) return initializing
    initializing = (async () => {
      await dependencies.recover()
      if (disposed) return
      await dependencies.initialize()
      if (!disposed) initialized = true
    })().finally(() => {
      initializing = null
    })
    return initializing
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    for (const owner of dependencies.dispose) {
      try {
        owner()
      } catch {
        // Disposal is best effort and must not reject the public synchronous API.
      }
    }
  }

  return { init, dispose }
}
