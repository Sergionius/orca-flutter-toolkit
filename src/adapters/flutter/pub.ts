import type { PubPlan } from '../../domain/quality/pub.ts'

export type PubExecutor = (plan: PubPlan) => Promise<unknown>

// Terminal execution is deliberately injected: the adapter only describes the Flutter command.
export const flutterPubCommand = (plan: PubPlan): PubPlan => ({ ...plan })
