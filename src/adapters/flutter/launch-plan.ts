import { realpathSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { isInside } from '../../domain/projects/analysis.ts'
import { sdkInvocation } from './sdk.ts'
import { createLaunchPlan, type LaunchPlanInput } from '../../domain/configuration/plan.ts'
import type { LaunchConfig, LaunchDevice, LaunchKind, LaunchPlan } from '../../domain/configuration/launch.ts'

export type { LaunchConfig, LaunchDevice, LaunchKind, LaunchPlan }
export function launchPlan(config: LaunchConfig, ws: { path: string }, kind: LaunchKind, device: LaunchDevice | null | undefined, sdkMode: string, sdkPath = ''): LaunchPlan {
  const root = ws.path
  const expandCwd = (value: string): string => value.replace(/\$\{([^}]+)\}/g, (_match, key: string) => {
    if (key === 'workspaceFolder' || key === 'workspaceRoot') return root
    if (key === 'workspaceFolderBasename') return basename(root)
    throw new Error(`Unsupported launch variable: ${key}`)
  })
  const cwd = config.cwd ? resolve(root, expandCwd(config.cwd)) : root
  const dir = config.cwd ? realpathSync(cwd) : root
  if (config.cwd) {
    const base = realpathSync(root)
    if ((base !== dir && !isInside(base, dir)) || !statSync(dir).isDirectory()) throw new Error('Launch cwd must be a directory inside the workspace')
  }
  return createLaunchPlan({ config, root, kind, device, cwd: dir, sdk: sdkInvocation('flutter', dir, sdkMode, sdkPath) } satisfies LaunchPlanInput)
}
export { launchArguments } from '../../domain/configuration/launch.ts'
