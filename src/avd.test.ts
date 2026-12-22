import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { androidSdkRoot, avdCreatePlan, installedImages } from './adapters/flutter/avd.ts'

test('only installed, package-backed images are offered and creation is a validated plan, not execution', (t) => {
  const sdk = mkdtempSync(join(tmpdir(), 'avd-sdk-'))
  const home = mkdtempSync(join(tmpdir(), 'avd-home-'))
  t.after(() => { rmSync(sdk, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }) })
  const path = join(sdk, 'system-images/android-35/google_apis/arm64-v8a')
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'package.xml'), '<package/>')
  mkdirSync(join(sdk, 'system-images/android-99/google_apis/arm64-v8a'), { recursive: true })
  mkdirSync(join(sdk, 'system-images/android-35/android-tv/x86_64'), { recursive: true })
  writeFileSync(join(sdk, 'system-images/android-35/android-tv/x86_64/package.xml'), '<package/>')
  mkdirSync(join(sdk, 'cmdline-tools/latest/bin'), { recursive: true })
  writeFileSync(join(sdk, 'cmdline-tools/latest/bin/avdmanager'), '')
  const images = installedImages(sdk)
  assert.deepEqual(images.map((image) => image.id), ['system-images;android-35;android-tv;x86_64', 'system-images;android-35;google_apis;arm64-v8a'])
  assert.throws(() => avdCreatePlan('DemoTV', images[0].id, images, sdk, home), /hardware profile/)
  const image = images.find((entry) => entry.id.includes('google_apis'))
  const plan = avdCreatePlan('Demo_35', image.id, images, sdk, home)
  assert.deepEqual(plan.args, ['create', 'avd', '--name', 'Demo_35', '--package', image.id, '--device', 'pixel'])
  assert.throws(() => avdCreatePlan('bad;command', image.id, images, sdk, home), /AVD name/)
  assert.throws(() => avdCreatePlan('Demo_35', 'system-images;android-37;evil', images, sdk, home), /installed/)
  mkdirSync(join(home, '.android/avd'), { recursive: true })
  writeFileSync(join(home, '.android/avd/Demo_35.ini'), '')
  assert.throws(() => avdCreatePlan('Demo_35', image.id, images, sdk, home), /already exists/)
})

test('SDK root preserves override and environment priority', (t) => {
  const sdk = mkdtempSync(join(tmpdir(), 'avd-sdk-'))
  t.after(() => rmSync(sdk, { recursive: true, force: true }))
  mkdirSync(join(sdk, 'system-images'), { recursive: true })
  const envRoot = join(sdk, 'env')
  mkdirSync(join(envRoot, 'system-images'), { recursive: true })
  assert.equal(androidSdkRoot({ override: () => sdk, env: { ANDROID_SDK_ROOT: envRoot }, platform: 'linux', home: '/missing' }), sdk)
  assert.equal(androidSdkRoot({ env: { ANDROID_SDK_ROOT: envRoot }, platform: 'linux', home: '/missing' }), envRoot)
})

test('images outside the SDK are not followed through symlinks', (t) => {
  const sdk = mkdtempSync(join(tmpdir(), 'avd-sdk-'))
  const outside = mkdtempSync(join(tmpdir(), 'avd-outside-'))
  t.after(() => { rmSync(sdk, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }) })
  mkdirSync(join(sdk, 'system-images/android-35/google_apis'), { recursive: true })
  writeFileSync(join(outside, 'package.xml'), '')
  symlinkSync(outside, join(sdk, 'system-images/android-35/google_apis/arm64-v8a'))
  assert.deepEqual(installedImages(sdk), [])
})
