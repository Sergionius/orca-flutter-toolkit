import { enablablePlatforms, PLATFORMS } from '../devices/platforms.ts'

export { PLATFORMS }
export function availableProjectPlatforms(present: readonly string[], requested: readonly string[] = []): string[] {
  return enablablePlatforms([...present], [...requested])
}
