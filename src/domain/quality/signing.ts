export type SigningLevel = 'ok' | 'warning' | 'error' | 'unknown'
export type SigningResult = { platform: string; level: SigningLevel; messages: string[] }
export type ReleaseTarget = 'apk' | 'aab' | 'ipa'
export const isReleaseTarget = (target: string): target is ReleaseTarget => target === 'apk' || target === 'aab' || target === 'ipa'
export const releasePlatform = (target: string): 'android' | 'ios' | null => target === 'ipa' ? 'ios' : target === 'apk' || target === 'aab' ? 'android' : null
export const signingResult = (platform: string, level: SigningLevel, messages: string[]): SigningResult => ({ platform, level, messages })
