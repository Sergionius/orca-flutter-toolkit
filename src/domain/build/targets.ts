export type BuildTargetSpec = {
  command: string
  directory: string
  folder: string
  modes: string[]
  hosts?: string[]
}

export type BuildTargetChoice = { target: string; modes: string[] }

export const BUILD_TARGETS: Readonly<Record<string, BuildTargetSpec>> = {
  apk: { command: 'apk', directory: 'build/app/outputs/flutter-apk', folder: 'android', modes: ['debug', 'release'] },
  aab: { command: 'appbundle', directory: 'build/app/outputs/bundle', folder: 'android', modes: ['release'] },
  ipa: { command: 'ipa', directory: 'build/ios/ipa', folder: 'ios', modes: ['release'], hosts: ['darwin'] },
  ios: { command: 'ios', directory: 'build/ios/iphoneos', folder: 'ios', modes: ['debug', 'release'], hosts: ['darwin'] },
  web: { command: 'web', directory: 'build/web', folder: 'web', modes: ['release'] },
  macos: { command: 'macos', directory: 'build/macos/Build/Products', folder: 'macos', modes: ['debug', 'release'], hosts: ['darwin'] },
  linux: { command: 'linux', directory: 'build/linux/x64/release/bundle', folder: 'linux', modes: ['debug', 'release'], hosts: ['linux'] },
  windows: { command: 'windows', directory: 'build/windows/x64/runner', folder: 'windows', modes: ['debug', 'release'], hosts: ['win32'] }
}

export function buildTargets(platform: string): BuildTargetChoice[] {
  return Object.entries(BUILD_TARGETS)
    .filter(([, spec]) => !spec.hosts || spec.hosts.includes(platform))
    .map(([target, spec]) => ({ target, modes: [...spec.modes] }))
}

export function buildTarget(target: unknown, mode: string, platform: string): BuildTargetSpec {
  const spec = typeof target === 'string' && Object.hasOwn(BUILD_TARGETS, target) ? BUILD_TARGETS[target] : null
  if (!spec || !['debug', 'release'].includes(mode)) throw new Error('Invalid build target or mode.')
  if (!spec.modes.includes(mode)) throw new Error(`${target!.toString().toUpperCase()} builds take ${spec.modes.join(' or ')} mode.`)
  const hostLabels: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }
  if (spec.hosts && !spec.hosts.includes(platform)) {
    throw new Error(`${target!.toString().toUpperCase()} builds need ${spec.hosts.map((host) => hostLabels[host]).join(', ')}.`)
  }
  return spec
}

export function artifactDirectory(target: string, mode: string, spec: BuildTargetSpec): string {
  if (target === 'linux') return `build/linux/x64/${mode}/bundle`
  if (target === 'windows') return `build/windows/x64/runner/${mode === 'debug' ? 'Debug' : 'Release'}`
  if (target === 'macos') return `build/macos/Build/Products/${mode === 'debug' ? 'Debug' : 'Release'}`
  return spec.directory
}
