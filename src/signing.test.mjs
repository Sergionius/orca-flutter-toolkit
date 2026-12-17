import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { androidSigning, iosSigning, releaseChecks } from './signing.mjs'

function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'signing-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const TEMPLATE_KTS = `android {
    namespace = "com.example.app"
    defaultConfig { applicationId = "com.example.app" }
    buildTypes {
        release {
            // TODO: Add your own signing config for the release build.
            // Signing with the debug keys for now, so \`flutter run --release\` works.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}`

const RELEASE_KTS = `android {
    val keystoreProperties = Properties()
    val keystorePropertiesFile = rootProject.file("key.properties")
    if (keystorePropertiesFile.exists()) {
        keystoreProperties.load(keystorePropertiesFile.inputStream())
    }
    signingConfigs {
        create("release") {
            keyAlias = keystoreProperties["keyAlias"] as String
            keyPassword = keystoreProperties["keyPassword"] as String
            storeFile = keystoreProperties["storeFile"]?.let { file(it) }
            storePassword = keystoreProperties["storePassword"] as String
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
        }
    }
}`

const KEY_PROPERTIES = 'storePassword=secret one\nkeyPassword=secret two\nkeyAlias=upload\nstoreFile=../upload-keystore.jks\n'

test('a release build type signed with the debug key is an error, as in the Flutter template', (t) => {
  const root = project(t, { 'android/app/build.gradle.kts': TEMPLATE_KTS, 'android/app/src/main/AndroidManifest.xml': '' })
  const check = androidSigning(root)
  assert.equal(check.platform, 'android')
  assert.equal(check.level, 'error')
  assert.match(check.messages[0], /debug keystore/)
  const groovy = project(t, { 'android/app/build.gradle': 'buildTypes {\n    release {\n        signingConfig signingConfigs.debug\n    }\n}\n' })
  assert.equal(androidSigning(groovy).level, 'error')
  assert.equal(androidSigning(project(t, {})).level, 'unknown')
})

test('a configured release signing is judged by the files a fresh worktree tends to lack', (t) => {
  const complete = project(t, {
    'android/app/build.gradle.kts': RELEASE_KTS, 'android/key.properties': KEY_PROPERTIES, 'android/upload-keystore.jks': 'bytes'
  })
  const ok = androidSigning(complete)
  assert.equal(ok.level, 'ok')
  assert.ok(ok.messages.join(' ').includes('"release" signing configuration'))
  assert.equal(JSON.stringify(ok).includes('secret'), false, 'no key password is ever reported')
  assert.equal(androidSigning(project(t, { 'android/app/build.gradle.kts': RELEASE_KTS })).level, 'warning')
  assert.match(androidSigning(project(t, { 'android/app/build.gradle.kts': RELEASE_KTS })).messages[0], /key\.properties is missing/)
  assert.match(androidSigning(project(t, { 'android/app/build.gradle.kts': RELEASE_KTS, 'android/key.properties': KEY_PROPERTIES })).messages[0], /keystore .* was not found/)
  assert.equal(androidSigning(project(t, { 'android/app/build.gradle.kts': RELEASE_KTS, 'android/key.properties': 'keyAlias=upload\n' })).level, 'warning')
})

test('values that come from the environment or properties are reported as not verifiable', (t) => {
  const dynamic = `android {
    signingConfigs {
        create("release") {
            storeFile file(System.getenv("KEYSTORE_PATH"))
            storePassword System.getenv("STORE_PASSWORD")
        }
    }
    buildTypes { release { signingConfig = signingConfigs.release } }
}`
  const check = androidSigning(project(t, { 'android/app/build.gradle.kts': dynamic }))
  assert.equal(check.level, 'unknown')
  assert.match(check.messages.join(' '), /environment variables/)
  const nothing = androidSigning(project(t, { 'android/app/build.gradle.kts': 'android { buildTypes { release { minifyEnabled = true } } }' }))
  assert.equal(nothing.level, 'unknown')
  assert.match(nothing.messages[0], /No signing configuration/)
})

const PBX = (debugTeam, releaseTeam = debugTeam) => `/* Begin XCBuildConfiguration section */
		97C147031900CF0700CF770A /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_STYLE = Automatic;
				${debugTeam ? `DEVELOPMENT_TEAM = ${debugTeam};` : ''}
				name = Debug;
			};
		};
		97C147041900CF0700CF770A /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_STYLE = Automatic;
				${releaseTeam ? `DEVELOPMENT_TEAM = ${releaseTeam};` : ''}
				name = Release;
			};
		};
/* End XCBuildConfiguration section */`

test('iOS signing is judged from the Xcode project: team, Release configuration and manual profiles', (t) => {
  const files = (pbx) => ({ 'ios/Runner.xcodeproj/project.pbxproj': pbx })
  assert.equal(iosSigning(project(t, {})).level, 'unknown')
  const none = iosSigning(project(t, files(PBX(null))))
  assert.equal(none.level, 'warning')
  assert.match(none.messages[0], /No DEVELOPMENT_TEAM/)
  const debugOnly = iosSigning(project(t, files(PBX('TEAM1234', null))))
  assert.equal(debugOnly.level, 'warning')
  assert.match(debugOnly.messages[0], /only for Debug/)
  const ok = iosSigning(project(t, files(PBX('TEAM1234'))))
  assert.equal(ok.level, 'ok')
  assert.match(ok.messages[0], /Release configuration/)
  const manual = iosSigning(project(t, files(PBX('TEAM1234').replaceAll('CODE_SIGN_STYLE = Automatic', 'CODE_SIGN_STYLE = Manual'))))
  assert.equal(manual.level, 'warning')
  assert.match(manual.messages[0], /no provisioning profile/)
})

test('release checks exist for store targets only', (t) => {
  const root = project(t, { 'android/app/build.gradle.kts': TEMPLATE_KTS, 'ios/Runner.xcodeproj/project.pbxproj': PBX('TEAM1234') })
  assert.deepEqual(releaseChecks(root, 'aab').map((c) => [c.platform, c.level]), [['android', 'error']])
  assert.deepEqual(releaseChecks(root, 'apk').map((c) => c.level), ['error'])
  assert.deepEqual(releaseChecks(root, 'ipa').map((c) => [c.platform, c.level]), [['ios', 'ok']])
  assert.deepEqual(releaseChecks(root, 'web'), [])
})
