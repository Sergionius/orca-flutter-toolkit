import { join as joinPath } from 'node:path'
import { buildArguments } from '../../domain/build/plan.ts'
import { artifactDirectory, buildTarget } from '../../domain/build/targets.ts'
import { launchPlan, type LaunchConfig, type LaunchPlan } from './launch-plan.ts'
import { launchArguments } from '../../domain/configuration/launch.ts'

export type BuildWorkspace = { path: string; mode: string; sdkPath?: string }
export type BuildPlanResult = LaunchPlan & { target: string; directory: string; artifactPath: string }

export function buildPlan(
  ws: BuildWorkspace,
  config: LaunchConfig,
  target: unknown,
  mode: string,
  platform: string,
  directoryExists: (path: string) => boolean = () => true
): BuildPlanResult {
  const spec = buildTarget(target, mode, platform)
  if (!directoryExists(joinPath(ws.path, spec.folder))) throw new Error(`Enable ${spec.folder} for this project first: the ${spec.folder}/ folder is missing.`)
  const plan = launchPlan({ ...config, request: 'launch', deviceId: undefined }, ws, { args: `run --${mode}`, mode }, null, ws.mode, ws.sdkPath ?? '')
  const argv = buildArguments({ targetCommand: spec.command, mode, launchArguments: launchArguments(plan), fvm: plan.file === 'fvm' })
  const directory = artifactDirectory(target as string, mode, spec)
  return { ...plan, argv, target: target as string, directory, artifactPath: joinPath(plan.cwd, directory) }
}
