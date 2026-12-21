import type { OrcaAPI } from './orca-ambient.ts'
import { createSession } from './composition-session.ts'
import { createActivityCoordinator, type ActivityCoordinator } from './application/session/activity.ts'
import type { DeviceCommands } from './composition-session.ts'

type SessionOptions = {
  spawnFlutter?: Parameters<typeof createSession>[2]
  onLaunch?: Parameters<typeof createSession>[3]
  deviceCommands?: DeviceCommands
  widgetConnect?: Parameters<typeof createSession>[5]
  activity?: ActivityCoordinator
}

/** The worker's only production composition entry point. */
export function createApplication(
  orca: OrcaAPI,
  onChange: () => void,
  optionsOrSpawn: SessionOptions | Parameters<typeof createSession>[2] = {},
  onLaunch: Parameters<typeof createSession>[3] = null,
  deviceCommands: DeviceCommands = {},
  widgetConnect: Parameters<typeof createSession>[5] = null,
  activity: ActivityCoordinator = createActivityCoordinator()
) {
  const options = typeof optionsOrSpawn === 'function'
    ? { spawnFlutter: optionsOrSpawn, onLaunch, deviceCommands, widgetConnect, activity }
    : optionsOrSpawn
  return createSession(orca, onChange, options.spawnFlutter, options.onLaunch, options.deviceCommands, options.widgetConnect, options.activity ?? activity)
}

export type Application = ReturnType<typeof createApplication>
