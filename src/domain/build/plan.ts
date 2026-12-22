const BUILD_FLAGS = new Set(['--flavor', '-t', '--target', '--dart-define', '--dart-define-from-file', '--build-name', '--build-number'])

export type BuildArgumentsInput = {
  targetCommand: string
  mode: string
  launchArguments: string[]
  fvm: boolean
}

/** Builds Flutter's build argv from already prepared launch arguments. */
export function buildArguments(input: BuildArgumentsInput): string[] {
  const argv = [...(input.fvm ? ['flutter'] : []), 'build', input.targetCommand, `--${input.mode}`]
  for (let index = 0; index < input.launchArguments.length; index += 1) {
    const argument = input.launchArguments[index]
    if (argument === '--') break
    if (!BUILD_FLAGS.has(argument.split('=')[0])) continue
    argv.push(argument)
    if (!argument.includes('=')) {
      const value = input.launchArguments[++index]
      if (!value || value.startsWith('-')) throw new Error(`Missing value for ${argument}`)
      argv.push(value)
    }
  }
  return argv
}
