import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { flutterProjects, flutterProjectNames } from './projects.mjs'

test('discovery ignores pure Dart, generated packages and links; nested apps precede libraries', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'projects-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  function add(name, dependency) {
    mkdirSync(join(root, name, 'lib'), { recursive: true })
    writeFileSync(join(root, name, 'pubspec.yaml'), `name: test\ndependencies:\n  flutter: ${dependency}\n`)
  }
  add('.', '^1.0.0')
  add('build/gen', '{sdk: flutter}')
  symlinkSync(join(root, 'build/gen'), join(root, 'linked'), 'junction')
  assert.deepEqual(await flutterProjects(root), [])
  add('packages/ui', '{ sdk: flutter }')
  add('apps/mobile', '\n    sdk: "flutter" # local')
  writeFileSync(join(root, 'apps/mobile/lib/main.dart'), '')
  assert.deepEqual(await flutterProjects(root), [join('apps', 'mobile'), join('packages', 'ui')])
})

test('package labels use the pubspec name; an absent or invalid name falls back to the path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'projects-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  mkdirSync(join(root, 'packages', 'shared'), { recursive: true })
  writeFileSync(join(root, 'pubspec.yaml'), 'name: panavto_app # actual package name\n')
  writeFileSync(join(root, 'packages', 'shared', 'pubspec.yaml'), 'name: "shared_widgets"\n')
  assert.deepEqual(await flutterProjectNames(root, ['.', 'packages/shared']), { '.': 'panavto_app', 'packages/shared': 'shared_widgets' })
  writeFileSync(join(root, 'pubspec.yaml'), 'description: no name\n  name: nested_field\n')
  assert.equal((await flutterProjectNames(root, ['.']))['.'], basename(root))
})
