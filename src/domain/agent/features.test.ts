import test from 'node:test'
import assert from 'node:assert/strict'
import { AGENT_FEATURE_KEYS, agentFeatureEnabled, agentFeaturePolicy, requireAgentFeature } from './features.ts'

test('agent integration has six independent enabled-by-default switches', () => {
  assert.equal(AGENT_FEATURE_KEYS.length, 6)
  const policy = agentFeaturePolicy({ agentScreenshots: false, agentNetworkInspector: false })
  for (const key of AGENT_FEATURE_KEYS) assert.equal(policy[key], key === 'agentScreenshots' || key === 'agentNetworkInspector' ? false : true)
})

test('missing values enable features and explicit false is enforced', () => {
  assert.equal(agentFeatureEnabled(undefined, 'agentErrorDetection'), true)
  assert.throws(() => requireAgentFeature({ agentErrorDetection: false }, 'agentErrorDetection'), /disabled/)
  assert.doesNotThrow(() => requireAgentFeature({ agentErrorDetection: true }, 'agentErrorDetection'))
})
