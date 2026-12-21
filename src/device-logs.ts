// Compatibility facade. Device log rules live in the domain layer.
export { deviceLogPlan, nativeLogLines, redactLine } from './domain/devices/logs.ts'
export type { DeviceLike, NativeLogPlan } from './domain/devices/logs.ts'
