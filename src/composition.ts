import type { OrcaAPI } from './orca-ambient.ts'
import { createSession } from './session.ts'
import { createActivityCoordinator, type ActivityCoordinator } from './application/session/activity.ts'
import type { DeviceCommands } from './session.ts'

type SessionOptions = {
  spawnFlutter?: Parameters<typeof createSession>[2]
  onLaunch?: Parameters<typeof createSession>[3]
  deviceCommands?: DeviceCommands
  widgetConnect?: Parameters<typeof createSession>[5]
  activity?: ActivityCoordinator
}

/** The worker's only production composition entry point. */
export function createApplication(orca: OrcaAPI, onChange: () => void, options: SessionOptions = {}) {
  return createSession(orca, onChange, options.spawnFlutter, options.onLaunch, options.deviceCommands, options.widgetConnect, options.activity ?? createActivityCoordinator())
}
