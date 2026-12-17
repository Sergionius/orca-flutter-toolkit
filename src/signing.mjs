import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

// Read-only checks before a store release build. They read the Gradle and Xcode files the way a person
// would and warn about the classic surprises: a release build type signed with the debug key, a
// key.properties or keystore that a fresh worktree lacks, no iOS development team. They never prove
// that an artifact can be published, and they never read or print key passwords.

const read = (path) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

// The text between the braces that follow the first match of `opener`.
function blockOf(text, opener) {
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

const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

// `storeFile`, `storePassword`, `keyAlias`, `keyPassword`: names only, values stay in the file.
function keyProperties(projectPath) {
  const text = read(join(projectPath, 'android', 'key.properties'))
  if (text === null) return null
  const entries = {}
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at > 0 && !line.startsWith('#')) entries[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return entries
}

function signingConfigUsed(text) {
  // `signingConfig = signingConfigs.getByName("release")`, `signingConfig signingConfigs.release`,
  // `signingConfig = signingConfigs.release`, `signingConfig signingConfigs["release"]`.
  const match = /signingConfig\s*=?\s*signingConfigs\s*(?:\.getByName\(\s*|\.|\[)["']?([A-Za-z0-9_]+)/.exec(text)
  return match ? match[1] : null
}

export function androidSigning(projectPath) {
  const android = join(projectPath, 'android')
  const gradle = ['app/build.gradle.kts', 'app/build.gradle'].map((file) => [file, read(join(android, file))]).find(([, text]) => text !== null)
  const result = (level, ...messages) => ({ platform: 'android', level, messages })
  if (!gradle) return result('unknown', 'No android/app/build.gradle file found.')
  const text = withoutComments(gradle[1])
  const dynamic = /System\.getenv|providers\.environmentVariable|System\.getProperty|findProperty|hasProperty/.test(text)
  const properties = keyProperties(projectPath)
  const references = /key\.properties/.test(text)

  // Where the keystore that key.properties names would be: Gradle's file() resolves against the app module.
  let keystore = null
  if (properties?.storeFile) {
    const candidates = [properties.storeFile, join(android, 'app', properties.storeFile), join(android, properties.storeFile)]
    keystore = candidates.find((path) => existsSync(isAbsolute(path) ? path : resolve(projectPath, path))) ?? null
  }
  const release = blockOf(text, /\brelease\s*\{/)
  const used = release ? signingConfigUsed(release) : null
  const messages = []

  if (used === 'debug') {
    messages.push('The release build type is signed with the debug keystore. Stores reject such artifacts; keep them for internal testing only.')
    return result('error', ...messages)
  }
  if (!used) {
    messages.push(dynamic
      ? 'Signing comes from environment variables or Gradle properties; the result depends on this machine or CI.'
      : 'No signing configuration was found for the release build type. A release APK or App Bundle would be signed with the debug key or fail.')
    return result('unknown', ...messages)
  }
  // `used` names a signing configuration other than debug.
  {
    if (references && properties === null) {
      messages.push(`android/key.properties is missing, although build.gradle reads it for "${used}". The release build will fail until the file is in place.`)
      return result('warning', ...messages)
    }
    if (properties && !properties.storeFile) {
      messages.push('android/key.properties has no storeFile entry.')
      return result('warning', ...messages)
    }
    if (properties?.storeFile && !keystore) {
      messages.push('The keystore named in android/key.properties was not found. A fresh worktree or another machine may lack it.')
      return result('warning', ...messages)
    }
    messages.push(`The release build type uses the "${used}" signing configuration${keystore ? ' and its keystore file is present' : ''}.`)
    if (dynamic) messages.push('Some signing values come from environment variables or Gradle properties; check them before publishing.')
    return result(dynamic ? 'unknown' : 'ok', ...messages)
  }
}

export function iosSigning(projectPath) {
  const pbxproj = read(join(projectPath, 'ios', 'Runner.xcodeproj', 'project.pbxproj'))
  const result = (level, ...messages) => ({ platform: 'ios', level, messages })
  if (pbxproj === null) return result('unknown', 'No ios/Runner.xcodeproj/project.pbxproj found.')
  // Each XCBuildConfiguration starts with `A1B2… /* Release */ = {` and ends with its `name = Release;`.
  const teams = new Set()
  const styled = new Set()
  const withTeam = new Set()
  for (const chunk of pbxproj.split(/(?=\b[A-F0-9]{24} \*\/ = \{)|(?=\b[A-F0-9]{24} \/\* [A-Za-z]+ \*\/ = \{)/)) {
    const name = /\bname = ([A-Za-z ]+);/.exec(chunk)?.[1]
    if (!name) continue
    for (const team of chunk.matchAll(/DEVELOPMENT_TEAM = ([A-Za-z0-9]+);/g)) teams.add(team[1])
    for (const style of chunk.matchAll(/CODE_SIGN_STYLE = (Automatic|Manual);/g)) styled.add(style[1])
    if (/DEVELOPMENT_TEAM = [A-Za-z0-9]+;/.exec(chunk)) withTeam.add(name.trim())
  }
  const messages = []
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
export function releaseChecks(projectPath, target) {
  if (target === 'apk' || target === 'aab') return [androidSigning(projectPath)]
  if (target === 'ipa') return [iosSigning(projectPath)]
  return []
}
