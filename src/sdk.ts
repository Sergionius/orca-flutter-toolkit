import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

// FVM looks for .fvmrc (current) or .fvm/fvm_config.json (legacy) in the project and its parents.
export function findFvmRoot(dir: string): string | null {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.fvmrc')) || existsSync(join(d, '.fvm', 'fvm_config.json'))) return d
    if (dirname(d) === d) return null
  }
}

export const SDK_MODES = ['auto', 'fvm', 'flutter']

// mode: `auto` uses FVM only when the project pins it, `fvm` always, `flutter` never (the sdkMode setting).
const useFvm = (dir: string | null, mode: string): boolean =>
  mode === 'fvm' || (mode !== 'flutter' && Boolean(dir && findFvmRoot(dir)))

// A GUI-launched worker does not inherit the user's login-shell PATH. Prefer an explicit SDK,
// then FLUTTER_ROOT, PATH, then a few conventional local installs.
// A configured path is authoritative: a typo must not silently run another Flutter version.
export function sdkRoot(path = '', env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string | null {
  const checked = (value: string, label: string): string => {
    const expanded = value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value
    if (!isAbsolute(expanded)) throw new Error(`${label} must be an absolute Flutter SDK directory.`)
    const root = resolve(expanded)
    if (!existsSync(join(root, 'bin', 'flutter')) || !existsSync(join(root, 'bin', 'dart'))) {
      throw new Error(`${label} is not a Flutter SDK (expected bin/flutter and bin/dart): ${root}`)
    }
    return root
  }
  if (typeof path === 'string' && path.trim()) return checked(path.trim(), 'Flutter SDK path')
  if (env.FLUTTER_ROOT) return checked(env.FLUTTER_ROOT, 'FLUTTER_ROOT')
  // Preserve explicit PATH shims (including test runners) ahead of conventional guesses.
  if (env.PATH?.split(process.platform === 'win32' ? ';' : ':').some((part) => existsSync(join(part, 'flutter')))) return null
  for (const root of [join(home, 'development', 'flutter'), join(home, 'develop', 'flutter'), join(home, 'flutter')]) {
    if (existsSync(join(root, 'bin', 'flutter')) && existsSync(join(root, 'bin', 'dart'))) return root
  }
  return null
}

export type SdkInvocation = { file: string; prefix: string[] }

export function sdkInvocation(
  tool: 'flutter' | 'dart',
  dir: string | null,
  mode = 'auto',
  path = '',
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir()
): SdkInvocation {
  if (tool !== 'flutter' && tool !== 'dart') throw new Error('Unsupported SDK tool')
  if (useFvm(dir, mode)) return { file: 'fvm', prefix: [tool] }
  const root = sdkRoot(path, env, home)
  if (root) return { file: join(root, 'bin', tool), prefix: [] }
  if (env.PATH?.split(process.platform === 'win32' ? ';' : ':').some((part) => existsSync(join(part, tool)))) return { file: tool, prefix: [] }
  throw new Error('Flutter SDK not found. Set Flutter SDK path in Flutter Toolkit settings (SDK root directory).')
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`
export function flutterCommand(dir: string | null, mode = 'auto', path = ''): string {
  const { file, prefix } = sdkInvocation('flutter', dir, mode, path)
  return [file, ...prefix].map((part) => isAbsolute(part) ? shellQuote(part) : part).join(' ')
}

export function dartCommand(dir: string | null, mode = 'auto', path = ''): string {
  const { file, prefix } = sdkInvocation('dart', dir, mode, path)
  return [file, ...prefix].map((part) => isAbsolute(part) ? shellQuote(part) : part).join(' ')
}
