export type Lifecycle = { dispose(): void }

/** Owns worker shutdown hooks without exposing Node signals to application services. */
export function registerLifecycle(owner: Lifecycle, processLike: NodeJS.Process = process) {
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    owner.dispose()
  }
  processLike.once('exit', stop)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    processLike.on(signal, () => {
      stop()
      if (processLike.listenerCount(signal) === 1) processLike.exit(128)
    })
  }
  return stop
}
