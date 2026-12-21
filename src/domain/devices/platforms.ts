export const PLATFORMS: string[] = ['android', 'ios', 'web', 'macos', 'linux', 'windows', 'fuchsia']
export type Platform = string

export function platformTypeOf(targetPlatform: unknown): string | null {
  const value = String(targetPlatform ?? '')
  if (value.startsWith('android')) return 'android'
  if (value.startsWith('ios')) return 'ios'
  if (value === 'darwin') return 'macos'
  if (value.startsWith('web')) return 'web'
  if (value.startsWith('linux')) return 'linux'
  if (value.startsWith('windows')) return 'windows'
  if (value.startsWith('fuchsia')) return 'fuchsia'
  return null
}

export function enablablePlatforms(present: string[], platformTypes: string[]): string[] {
  const have = new Set(present)
  return [...new Set(platformTypes)].filter((platform) => PLATFORMS.includes(platform as Platform) && !have.has(platform))
}
