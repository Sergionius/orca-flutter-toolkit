import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { signingResult, type SigningLevel, type SigningResult } from '../../domain/quality/signing.ts'
export type SigningReport = SigningResult

// Read-only checks before a store release build. They read the Gradle and Xcode files the way a person
// would and warn about the classic surprises: a release build type signed with the debug key, a
// key.properties or keystore that a fresh worktree lacks, no iOS development team. They never prove
// that an artifact can be published, and they never read or print key passwords.

type SigningResultFactory = (level: SigningLevel, ...messages: string[]) => SigningReport

const read = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

// The text between the braces that follow the first match of `opener`.
function blockOf(text: string, opener: RegExp): string | null {
  const match = opener.exec(text)
  if (!match) return null
  const open = text.indexOf('{', match.index)
  if (open < 0) return null
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i)
  }
  return null
}

const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

// `storeFile`, `storePassword`, `keyAlias`, `keyPassword`: names only, values stay in the file.
function properties(path: string): Record<string, string> | null {
  const text = read(path)
  if (text === null) return null
  const entries: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at > 0 && !line.startsWith('#')) entries[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return entries
}

const DYNAMIC = /System\.getenv|providers\.environmentVariable|System\.getProperty|findProperty|hasProperty/
const isDynamic = (block: string | null): boolean => DYNAMIC.test(block ?? '')

function signingConfigUsed(block: string | null): string | null {
  // `signingConfig = signingConfigs.getByName("release")`, `signingConfig signingConfigs.release`,
  // `signingConfig = signingConfigs.release`, `signingConfig signingConfigs["release"]`.
  const match = /signingConfig\s*=?\s*signingConfigs\s*(?:\.getByName\(\s*|\.|\[)["']?([A-Za-z0-9_]+)/.exec(block ?? '')
  return match ? match[1] : null
}

// The properties files the Gradle file names, and whether each is in place. `rootProject.file("x")`
// resolves under android/, `file("x")` in the app module under android/app/.
type SigningProperties = { name: string; path: string | null; entries: Record<string, string> | null }

function propertiesFiles(text: string, android: string): SigningProperties[] {
  const names = [...new Set([...text.matchAll(/["']([A-Za-z0-9_.-]+\.properties)["']/g)].map((match) => match[1]))]
  const files = names.map((name) => {
    const candidates = [join(android, name), join(android, 'app', name)]
    const path = candidates.find((candidate) => existsSync(candidate)) ?? null
    return { name, path, entries: path ? properties(path) : null }
  })
  // Nothing named: the Flutter template's key.properties counts only when it is there.
  if (files.length) return files
  const conventional = join(android, 'key.properties')
  return existsSync(conventional) ? [{ name: 'key.properties', path: conventional, entries: properties(conventional) }] : []
}

export function androidSigning(projectPath: string): SigningReport {
  const android = join(projectPath, 'android')
  const gradle = (['app/build.gradle.kts', 'app/build.gradle'] as const)
    .map((file) => [file, read(join(android, file))] as const)
    .find(([, text]) => text !== null)
  const result: SigningResultFactory = (level, ...messages) => signingResult('android', level, messages)
  if (!gradle) return result('unknown', 'No android/app/build.gradle file found.')
  const text = withoutComments(gradle[1] as string)
  const signingBlock = blockOf(text, /signingConfigs\s*\{/)
  // The release build type, looked up inside buildTypes so a `release {` of signingConfigs is not mistaken for it.
  const buildTypes = blockOf(text, /\bbuildTypes\s*\{/)
  const release = buildTypes !== null ? blockOf(buildTypes, /\brelease\s*\{/) : blockOf(text, /\brelease\s*\{/)
  const used = signingConfigUsed(release)
  // Only signing code counts: an environment value elsewhere (versionCode, for example) says nothing about signing.
  const dynamic = isDynamic(signingBlock) || isDynamic(release)
  const messages: string[] = []

  if (used === 'debug') {
    messages.push('The release build type is signed with the debug keystore. Stores reject such artifacts; keep them for internal testing only.')
    return result('error', ...messages)
  }
  if (!used) {
    messages.push(dynamic
      ? 'Signing comes from environment variables or Gradle properties; the result depends on this machine or CI.'
      : 'No signing configuration was found for the release build type. A release APK or App Bundle would be unsigned or signed with the debug key.')
    return result('unknown', ...messages)
  }
  // `used` names a signing configuration other than debug.
  const files = propertiesFiles(text, android)
  const loaded = files.find((file) => file.entries?.storeFile)
  const missing = files.filter((file) => file.path === null)
  if (missing.length) {
    messages.push(`android/${missing[0].name} is missing, although build.gradle reads it for "${used}". The release build will fail until the file is in place.`)
    return result('warning', ...messages)
  }
  if (!loaded) {
    if (dynamic) {
      messages.push('Signing comes from environment variables or Gradle properties; the result depends on this machine or CI.')
      return result('unknown', ...messages)
    }
    const file = files[0]
    messages.push(file
      ? `android/${file.name} has no storeFile entry.`
      : `No properties file names the keystore of "${used}"; check the signing configuration before publishing.`)
    return result('warning', ...messages)
  }
  // Gradle's file() in the app module resolves against android/app; rootProject.file against android.
  const candidates = [loaded.entries!.storeFile, join(android, 'app', loaded.entries!.storeFile), join(android, loaded.entries!.storeFile)]
  const keystore = candidates.find((path) => existsSync(isAbsolute(path) ? path : resolve(projectPath, path))) ?? null
  if (!keystore) {
    messages.push(`The keystore named in android/${loaded.name} was not found. A fresh worktree or another machine may lack it.`)
    return result('warning', ...messages)
  }
  // A flavor may sign differently from the build type it is built with.
  const flavors = blockOf(text, /productFlavors\s*\{/)
  const debugFlavors = flavors === null ? [] : ([...flavors.matchAll(/\b([A-Za-z0-9_]+)\s*\{[^{}]*\}/g)] as RegExpMatchArray[])
    .map((match) => [match[1], signingConfigUsed(match[0])] as const)
    .filter(([, config]) => config === 'debug')
    .map(([name]) => name)
  messages.push(`The release build type uses the "${used}" signing configuration and its keystore file is present.`)
  if (debugFlavors.length) {
    messages.push(`The ${debugFlavors.map((name) => `"${name}"`).join(', ')} flavor${debugFlavors.length > 1 ? 's are' : ' is'} signed with the debug keystore.`)
    return result('warning', ...messages)
  }
  if (dynamic) messages.push('Some signing values come from environment variables or Gradle properties; check them before publishing.')
  return result(dynamic ? 'unknown' : 'ok', ...messages)
}

export function iosSigning(projectPath: string): SigningReport {
  const pbxproj = read(join(projectPath, 'ios', 'Runner.xcodeproj', 'project.pbxproj'))
  const result: SigningResultFactory = (level, ...messages) => signingResult('ios', level, messages)
  if (pbxproj === null) return result('unknown', 'No ios/Runner.xcodeproj/project.pbxproj found.')
  // Each XCBuildConfiguration starts with `A1B2… /* Release */ = {` and ends with its `name = Release;`.
  const teams = new Set<string>()
  const styled = new Set<string>()
  const withTeam = new Set<string>()
  for (const chunk of pbxproj.split(/(?=\b[A-F0-9]{24} \*\/ = \{)|(?=\b[A-F0-9]{24} \/\* [A-Za-z]+ \*\/ = \{)/)) {
    const name = /\bname = ([A-Za-z ]+);/.exec(chunk)?.[1]
    if (!name) continue
    for (const team of chunk.matchAll(/DEVELOPMENT_TEAM = ([A-Za-z0-9]+);/g)) teams.add(team[1])
    for (const style of chunk.matchAll(/CODE_SIGN_STYLE = (Automatic|Manual);/g)) styled.add(style[1])
    if (/DEVELOPMENT_TEAM = [A-Za-z0-9]+;/.exec(chunk)) withTeam.add(name.trim())
  }
  const messages: string[] = []
  if (styled.has('Manual') && !/PROVISIONING_PROFILE_SPECIFIER = [^;]+;/.test(pbxproj)) {
    messages.push('Manual code signing is selected but no provisioning profile is specified.')
    return result('warning', ...messages)
  }
  if (teams.size === 0) {
    messages.push('No DEVELOPMENT_TEAM is set in the Xcode project. Running on a device and exporting for App Store need a team.')
    return result('warning', ...messages)
  }
  if (![...withTeam].some((name) => /release/i.test(name))) {
    messages.push(`DEVELOPMENT_TEAM is set only for ${[...withTeam].join(', ')}; the Release configuration has none, so an App Store export stops for signing.`)
    return result('warning', ...messages)
  }
  messages.push(`A development team is set for the Release configuration${teams.size > 1 ? ' (more than one team appears in the project; the Runner target and the project should match)' : ''}.`)
  return result('ok', ...messages)
}

/** The checks for a build target, or an empty list for targets that are not store releases. */
export function releaseChecks(projectPath: string, target: string): SigningReport[] {
  if (target === 'apk' || target === 'aab') return [androidSigning(projectPath)]
  if (target === 'ipa') return [iosSigning(projectPath)]
  return []
}
