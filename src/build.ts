import { buildPlan } from './adapters/flutter/build-plan.ts'
import { LocalBuild } from './adapters/flutter/local-build.ts'
import { buildTargets as buildTargetsRule, type BuildTargetChoice } from './domain/build/targets.ts'
import { rememberBuild as rememberBuildRule } from './domain/build/history.ts'
import type { LaunchConfig } from './launch-plan.ts'
import type { BuildHistoryEntry, BuildSnapshot, BuildState } from './contracts/build.ts'

export type { BuildHistoryEntry, BuildSnapshot, BuildState } from './contracts/build.ts'
export type { BuildTargetChoice }
export { LocalBuild, buildPlan }

export function buildTargets(platform = process.platform): BuildTargetChoice[] {
  return buildTargetsRule(platform)
}

export type WorkspaceLike = { path: string; mode: string; sdkPath?: string }
export type BuildPlanResult = ReturnType<typeof buildPlan>

export function rememberBuild(
  history: BuildHistoryEntry[] | null | undefined,
  entry: Partial<BuildHistoryEntry> | null | undefined,
  limit = 10
): BuildHistoryEntry[] {
  return rememberBuildRule(history, entry, Date.now(), limit)
}

export type BuildRunPlan = BuildPlanResult
export type { LaunchConfig }
