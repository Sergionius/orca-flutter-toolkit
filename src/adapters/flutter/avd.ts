import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'

type DirEntry = import('node:fs').Dirent
export type SystemImage = { id: string; label: string }

export type AndroidSdkRootOptions = {
  override?: () => string | null
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
}

export function androidSdkRoot(options: AndroidSdkRootOptions = {}): string | null {
  if (options.override) return options.override()
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = options.home ?? env.HOME ?? ''
  const candidates = [env.ANDROID_SDK_ROOT, env.ANDROID_HOME,
    platform === 'darwin' ? join(home, 'Library/Android/sdk') : join(home, 'Android/Sdk')]
  return candidates.find((candidate) => candidate && existsSync(join(candidate, 'system-images'))) ?? null
}

export function createAndroidSdkAdapter(options: AndroidSdkRootOptions = {}) {
  return { root: () => androidSdkRoot(options), images: installedImages }
}
export function installedImages(sdk: string): SystemImage[] {
  const root = join(sdk, 'system-images')
  if (!existsSync(root)) return []
  const directories = (path: string): DirEntry[] => readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  const result: SystemImage[] = []
  for (const api of directories(root)) {
    if (!/^android-[0-9]+$/.test(api.name)) continue
    for (const variant of directories(join(root, api.name))) {
      if (!/^[a-z0-9_-]+$/.test(variant.name)) continue
      for (const abi of directories(join(root, api.name, variant.name))) {
        if (!/^[a-z0-9_-]+$/.test(abi.name)) continue
        const folder = join(root, api.name, variant.name, abi.name)
        const xml = join(folder, 'package.xml')
        if (!existsSync(xml) || !lstatSync(xml).isFile()) continue
        if (!realpathSync(folder).startsWith(realpathSync(root) + sep)) continue
        result.push({ id: `system-images;${api.name};${variant.name};${abi.name}`, label: `${api.name} · ${variant.name} · ${abi.name}` })
      }
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id))
}
export type AvdCreatePlan = { file: string; args: string[] }
export function avdCreatePlan(name: unknown, image: string, images: SystemImage[], sdk: string, home: string, hostPlatform = process.platform): AvdCreatePlan {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(name)) throw new Error('AVD name must be 2–40 letters, numbers, underscores or dashes, starting with a letter.')
  if (!images.some((item) => item.id === image)) throw new Error('Select an installed Android system image.')
  if (/;(?:android-tv|android-wear);/.test(image)) throw new Error('TV and Wear images need a matching hardware profile. Create those AVDs in Android Studio.')
  if (existsSync(join(home, '.android', 'avd', `${name}.avd`)) || existsSync(join(home, '.android', 'avd', `${name}.ini`))) throw new Error('An AVD with this name already exists.')
  if (hostPlatform === 'win32') throw new Error('AVD creation on Windows needs verification before enabling it.')
  const command = join(sdk, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
  if (!existsSync(command)) throw new Error('Android SDK command-line tools (avdmanager) are not installed.')
  return { file: command, args: ['create', 'avd', '--name', name, '--package', image, '--device', 'pixel'] }
}
