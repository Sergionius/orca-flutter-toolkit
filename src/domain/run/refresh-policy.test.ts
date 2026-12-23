import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyRefreshPath, classifyRefreshPaths, normalizeRefreshPath } from './refresh-policy.ts'

test('refresh policy classifies normalized package paths without filesystem access', () => {
  assert.equal(classifyRefreshPath('lib/widgets/card.dart'), 'reload')
  assert.equal(classifyRefreshPath('lib/main_dev.dart'), 'restart')
  assert.equal(classifyRefreshPath('lib/user.g.dart'), 'restart')
  assert.equal(classifyRefreshPath('assets/icons/app.svg'), 'restart')
  assert.equal(classifyRefreshPath('android/app/build.gradle'), 'rebuild')
  assert.equal(classifyRefreshPath('README.md'), 'ignore')
  assert.equal(classifyRefreshPaths(['lib/page.dart', 'lib/model.dart']), 'restart')
  assert.throws(() => normalizeRefreshPath('../outside.dart'), /outside/)
  assert.throws(() => normalizeRefreshPath('/absolute.dart'), /relative/)
})
