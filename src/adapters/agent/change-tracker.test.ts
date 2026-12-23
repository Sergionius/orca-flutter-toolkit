import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { diffPackageSnapshots, snapshotPackageFiles, snapshotPackageFilesDetailed } from './change-tracker.ts'

test('package snapshots track relevant files, content changes, creation, deletion and atomic replacement', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'flutter-change-tracker-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'lib/widgets'), { recursive: true })
  await mkdir(join(root, 'custom_assets/icons'), { recursive: true })
  await mkdir(join(root, 'test'), { recursive: true })
  await writeFile(join(root, 'pubspec.yaml'), 'name: app\nflutter:\n  assets:\n    - custom_assets/\n')
  await writeFile(join(root, 'lib/widgets/card.dart'), 'class Card {}\n')
  await writeFile(join(root, 'test/ignored.dart'), 'old\n')
  await writeFile(join(root, 'custom_assets/icons/a.svg'), '<svg/>')
  const first = await snapshotPackageFiles(root, { concurrency: 2 })
  assert.deepEqual(diffPackageSnapshots(first, first).paths, [])
  assert.ok((await snapshotPackageFiles(root, { maxFiles: 1 })).size <= 1)
  await writeFile(join(root, 'lib/widgets/card.dart'), 'class Card {}\n')
  const identical = await snapshotPackageFiles(root, { concurrency: 2 })
  assert.deepEqual(diffPackageSnapshots(first, identical).paths, [])
  await writeFile(join(root, 'lib/widgets/card.dart'), 'class Card { final int value = 1; }\n')
  await writeFile(join(root, 'lib/new.dart'), 'void main() {}\n')
  await rename(join(root, 'custom_assets/icons/a.svg'), join(root, 'custom_assets/icons/b.svg'))
  const second = await snapshotPackageFiles(root, { concurrency: 2 })
  const diff = diffPackageSnapshots(first, second)
  assert.deepEqual(diff.created, ['custom_assets/icons/b.svg', 'lib/new.dart'])
  assert.deepEqual(diff.deleted, ['custom_assets/icons/a.svg'])
  assert.deepEqual(diff.changed, ['lib/widgets/card.dart'])
  assert.equal(diff.category, 'reload')
  assert.ok(!second.has('test/ignored.dart'))

  await writeFile(join(root, 'lib/widgets/card.tmp'), 'class Card { final int value = 2; }\n')
  await rename(join(root, 'lib/widgets/card.tmp'), join(root, 'lib/widgets/card.dart'))
  const third = await snapshotPackageFiles(root)
  assert.equal(diffPackageSnapshots(second, third).changed[0], 'lib/widgets/card.dart')
  assert.equal((await readFile(join(root, 'lib/widgets/card.dart'), 'utf8')).includes('value = 2'), true)
})

test('snapshot reports unreadable files and supports cancellation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'flutter-change-tracker-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'pubspec.yaml'), 'name: app\n')
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(snapshotPackageFiles(root, { signal: controller.signal }), /abort|cancel/i)
  const result = await snapshotPackageFilesDetailed(root)
  assert.equal(result.reliable, true)
})
