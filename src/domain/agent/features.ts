/** Agent data-sharing switches. Missing settings intentionally mean enabled for backwards compatibility. */
export const AGENT_FEATURE_KEYS = [
  'agentAutoVerification',
  'agentScreenshots',
  'agentErrorDetection',
  'agentAutomaticErrorFeedback',
  'agentNetworkInspector',
  'agentWidgetVisualFeedback'
] as const

export type AgentFeature = typeof AGENT_FEATURE_KEYS[number]
export type AgentFeaturePolicy = Record<AgentFeature, boolean>

export const DEFAULT_AGENT_FEATURE_POLICY: AgentFeaturePolicy = Object.fromEntries(
  AGENT_FEATURE_KEYS.map((key) => [key, true])
) as AgentFeaturePolicy

export function agentFeatureEnabled(settings: Record<string, unknown> | null | undefined, feature: AgentFeature): boolean {
  return settings?.[feature] !== false
}

export function agentFeaturePolicy(settings: Record<string, unknown> | null | undefined): AgentFeaturePolicy {
  return Object.fromEntries(AGENT_FEATURE_KEYS.map((key) => [key, agentFeatureEnabled(settings, key)])) as AgentFeaturePolicy
}

/** A result must be checked immediately before crossing the worker boundary. */
export function requireAgentFeature(settings: Record<string, unknown> | null | undefined, feature: AgentFeature): void {
  if (!agentFeatureEnabled(settings, feature)) throw new Error(`Agent feature "${feature}" is disabled.`)
}
