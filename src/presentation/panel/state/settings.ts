import { atom } from 'orca'
import type { Language } from '../../../i18n.ts'

export const settings = atom<Record<string, unknown> | null>(null)
export const sdkPathDraft = atom('')
export const language = atom<Language>('en')

export const SDK_MODES: string[] = ['auto', 'fvm', 'flutter']
export const LANGUAGES: string[] = ['auto', 'en', 'ru', 'zh-CN']
export const AGENT_AUTO_REFRESH_MODES: string[] = ['off', 'reload', 'smart']
export const BOOLEAN_SETTINGS: string[] = ['hotReloadOnSave', 'formatOnSave', 'agentBridge', 'agentAutoVerification', 'agentScreenshots', 'agentErrorDetection', 'agentAutomaticErrorFeedback', 'agentNetworkInspector', 'agentWidgetVisualFeedback']
export const OFF_BY_DEFAULT = new Set<string>(['formatOnSave'])
