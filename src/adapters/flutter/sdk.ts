import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { FvmPinData } from '../../contracts/quality.ts'

export function findFvmRoot(dir: string): string | null {
  for (let current = dir; ; current = dirname(current)) {
    if (existsSync(join(current, '.fvmrc')) || existsSync(join(current, '.fvm', 'fvm_config.json'))) return current
    if (dirname(current) === current) return null
  }
}

export const SDK_MODES: string[] = ['auto', 'fvm', 'flutter']
const useFvm = (dir: string | null, mode: string) => mode === 'fvm' || (mode !== 'flutter' && Boolean(dir && findFvmRoot(dir)))

export function sdkRoot(path = '', env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  const checked = (value: string, label: string): string => {
    const expanded = value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value
    if (!isAbsolute(expanded)) throw new Error(`${label} must be an absolute Flutter SDK directory.`)
    const root = resolve(expanded)
    if (!existsSync(join(root, 'bin', 'flutter')) || !existsSync(join(root, 'bin', 'dart'))) {
      throw new Error(`${label} is not a Flutter SDK (expected bin/flutter and bin/dart): ${root}`)
    }
    return root
  }
  if (path.trim()) return checked(path.trim(), 'Flutter SDK path')
  if (env.FLUTTER_ROOT) return checked(env.FLUTTER_ROOT, 'FLUTTER_ROOT')
  if (Boolean(env.PATH?.split(process.platform === 'win32' ? ';' : ':').some((part) => existsSync(join(part, 'flutter'))))) return null
  for (const root of [join(home, 'development', 'flutter'), join(home, 'develop', 'flutter'), join(home, 'flutter')]) {
    if (existsSync(join(root, 'bin', 'flutter')) && existsSync(join(root, 'bin', 'dart'))) return root
  }
  return null
}

export type SdkInvocation = { file: string; prefix: string[] }
export function sdkInvocation(tool: 'flutter' | 'dart', dir: string | null, mode = 'auto', path = '', env = process.env, home = homedir()): SdkInvocation {
  if (useFvm(dir, mode)) return { file: 'fvm', prefix: [tool] }
  const root = sdkRoot(path, env, home)
  if (root) return { file: join(root, 'bin', tool), prefix: [] }
  if (env.PATH?.split(process.platform === 'win32' ? ';' : ':').some((part) => existsSync(join(part, tool)))) return { file: tool, prefix: [] }
  throw new Error('Flutter SDK not found. Set Flutter SDK path in Flutter Toolkit settings (SDK root directory).')
}
const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`
export function flutterCommand(dir: string | null, mode = 'auto', path = ''): string {
  const { file, prefix } = sdkInvocation('flutter', dir, mode, path)
  return [file, ...prefix].map((part) => isAbsolute(part) ? shellQuote(part) : part).join(' ')
}
export function dartCommand(dir: string | null, mode = 'auto', path = ''): string {
  const { file, prefix } = sdkInvocation('dart', dir, mode, path)
  return [file, ...prefix].map((part) => isAbsolute(part) ? shellQuote(part) : part).join(' ')
}

export { parseSdkVersion } from '../../domain/devices/sdk.ts'
export type { SdkVersionInfo } from '../../domain/devices/sdk.ts'

export type FvmPin = FvmPinData
export function fvmPin(dir: string): FvmPin {
  const root = findFvmRoot(dir)
  if (!root) return { pinned: false, version: null, root: null }
  let version: string | null = null
  for (const [file, keys] of [['.fvmrc', ['flutter', 'flutterSdkVersion', 'version']], [join('.fvm', 'fvm_config.json'), ['flutterSdkVersion', 'flutter', 'version']]] as Array<[string, string[]]>) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(root, file), 'utf8'))
      if (parsed && typeof parsed === 'object') {
        for (const key of keys) {
          const value = (parsed as Record<string, unknown>)[key]
          if (typeof value === 'string' && value) { version = value.slice(0, 40); break }
        }
      }
    } catch { /* a broken pin remains a pin */ }
    if (version) break
  }
  return { pinned: true, version, root }
}
