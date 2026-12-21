import { spawn } from 'node:child_process'
import type { OrcaAPI } from './orca-ambient.ts'
import { createApplication } from './composition.ts'
import { createActivityCoordinator, type ActivityCoordinator } from './application/session/activity.ts'
import type { ManagedRun } from './application/run/ports.ts'
import { openOrcaTab, TabUnavailable } from './adapters/orca/tabs.ts'

export { openOrcaTab, TabUnavailable }
export { sdkMode } from './composition-session.ts'
export type { SessionSnapshot } from './contracts/session.ts'

export type DeviceCommands = {
  listDevices?: (ws: unknown) => unknown
  sdkRoot?: () => string | null
  execFile?: (...args: any[]) => any
  spawn?: typeof spawn
  killStream?: (pid: number | undefined) => void
}

/** Compatibility facade for existing worker tests and internal consumers. */
export function createSession(
  orca: OrcaAPI,
  onChange: () => void,
  spawnFlutter = spawn,
  onLaunch: ((run: ManagedRun) => void | Promise<void>) | null = null,
  deviceCommands: DeviceCommands = {},
  widgetConnect: unknown = null,
  activity: ActivityCoordinator = createActivityCoordinator()
) {
  return createApplication(orca, onChange, { spawnFlutter, onLaunch, deviceCommands, widgetConnect, activity })
}
