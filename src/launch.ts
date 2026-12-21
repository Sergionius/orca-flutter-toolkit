// Compatibility facade for the launch configuration domain rules.
import { shellQuote as quoteLaunchArgument } from './domain/configuration/document.ts'
export {
  configuredDevice,
  validDeviceId,
  type LaunchConfig,
  type LaunchDevice,
  type LaunchKind,
  type LaunchPlan
} from './domain/configuration/launch.ts'
export {
  launchConfigurations,
  normalizeConfiguration,
  parseJsonc,
  shellQuote as quoteLaunchArgument,
  stripJsonc,
  updateLaunchDocument,
  type ConfigurationEntry,
  type LaunchDocumentUpdate,
  type NormalizedLaunchEntry
} from './domain/configuration/document.ts'
export type { LaunchConfiguration } from './contracts/configuration.ts'
export const shellQuote = (value: string): string => quoteLaunchArgument(value, process.platform)
