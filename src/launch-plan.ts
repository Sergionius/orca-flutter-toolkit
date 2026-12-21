// Compatibility facade. Launch rules live in domain/configuration and filesystem/SDK access in the Flutter adapter.
export { launchPlan, launchArguments } from './adapters/flutter/launch-plan.ts'
export type { LaunchConfig, LaunchDevice, LaunchKind, LaunchPlan } from './domain/configuration/launch.ts'
