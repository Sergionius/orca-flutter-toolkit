export type ActivityKind = 'run' | 'build'
export type ActivityPhase = 'starting' | 'running' | 'building' | 'cancelling'

export type ActivityReservation = {
  readonly workspaceId: string
  readonly kind: ActivityKind
  setPhase(phase: ActivityPhase): void
  release(): void
}

export type ActivityCoordinator = {
  reserve(workspaceId: string, kind: ActivityKind): ActivityReservation
  setPhase(workspaceId: string, phase: ActivityPhase): void
  current(workspaceId: string): { kind: ActivityKind; phase: ActivityPhase } | null
}

export function createActivityCoordinator(): ActivityCoordinator {
  const active = new Map<string, { kind: ActivityKind; phase: ActivityPhase }>()

  return {
    reserve(workspaceId, kind) {
      const existing = active.get(workspaceId)
      if (existing) {
        if (existing.kind === 'run') {
          if (kind === 'run') throw new Error('Flutter is already active in this workspace.')
          throw new Error('Stop the current run or build first.')
        }
        if (kind === 'run') throw new Error('Wait for the local build to finish.')
        throw new Error('Stop the current run or build first.')
      }
      const state: { kind: ActivityKind; phase: ActivityPhase } = {
        kind,
        phase: kind === 'run' ? 'starting' : 'building'
      }
      active.set(workspaceId, state)
      let released = false
      return {
        workspaceId,
        kind,
        setPhase(phase) {
          if (!released && active.get(workspaceId) === state) state.phase = phase
        },
        release() {
          if (!released && active.get(workspaceId) === state) {
            released = true
            active.delete(workspaceId)
          }
        }
      }
    },
    setPhase(workspaceId, phase) {
      const value = active.get(workspaceId)
      if (value) value.phase = phase
    },
    current(workspaceId) {
      const value = active.get(workspaceId)
      return value ? { ...value } : null
    }
  }
}
