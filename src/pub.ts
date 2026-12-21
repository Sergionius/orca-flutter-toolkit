// Compatibility facade for the quality domain. Runtime command execution remains outside this module.
export { parseOutdated, pubLinks, pubPlan } from './domain/quality/pub.ts'
export type { OutdatedPackage, OutdatedUpdate, PubInput, PubPlan } from './domain/quality/pub.ts'
