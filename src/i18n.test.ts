import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { RU, missingRussian, resolveLanguage, translate } from './i18n.ts'

const source = readFileSync(new URL('./panel.tsx', import.meta.url), 'utf8')

// Every text the panel can show: the literals passed to `t('…')`, the tool and group titles it looks up,
// the setting titles and descriptions, and the state and mode names it capitalizes.
function panelTexts() {
  const texts = new Set([...source.matchAll(/(?<![A-Za-z])t\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]))
  const groups = source.slice(source.indexOf('const TOOL_GROUPS'), source.indexOf('function ToolList'))
  for (const m of groups.matchAll(/title: '([^']+)'/g)) texts.add(m[1])
  const settings = source.slice(source.indexOf('const SETTING_TITLES'))
  for (const m of settings.matchAll(/: '([^']+)'/g)) texts.add(m[1])
  // A literal label, title or placeholder attribute bypasses `t`; it must still be translated.
  // (a placeholder that is only a path, such as "lib/main.dart", needs no translation)
  for (const m of source.matchAll(/\b(?:title|label|placeholder)="([^"{}]+)"/g)) if (!/^[\w-]*[./][\w./-]*$/.test(m[1])) texts.add(m[1])
  for (const name of ['error', 'running', 'building', 'cancelling', 'idle', 'stopping', 'starting', 'reloading', 'restarting', 'debug', 'profile', 'release']) {
    texts.add(name.charAt(0).toUpperCase() + name.slice(1))
  }
  for (const name of ['passed', 'failed', 'skipped', 'running', 'success', 'cancelled']) texts.add(name)
  return [...texts]
}

test('every panel text has a Russian translation and the dictionary holds nothing else', () => {
  const texts = panelTexts()
  assert.ok(texts.length > 100)
  assert.deepEqual(missingRussian(texts), [])
  const known = new Set(texts)
  assert.deepEqual(Object.keys(RU).filter((key) => !known.has(key)), [])
})

test('the dictionary has no duplicate keys: a second entry would silently replace the first', () => {
  const source = readFileSync(new URL('./i18n.ts', import.meta.url), 'utf8')
  const keys = [...source.matchAll(/^  ('(?:[^'\\]|\\.)*'): /gm)].map((m) => m[1])
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), [])
})

test('the panel language follows Orca unless the setting forces one', () => {
  assert.equal(resolveLanguage('en-US', undefined), 'en')
  assert.equal(resolveLanguage('ru-RU', undefined), 'ru')
  assert.equal(resolveLanguage('ru', 'en'), 'en')
  assert.equal(resolveLanguage('en-US', 'ru'), 'ru')
  assert.equal(resolveLanguage('de-DE', 'auto'), 'en')
  assert.equal(resolveLanguage('en-US', 'klingon'), 'en')
  assert.equal(resolveLanguage('ru-RU', true), 'ru')
})

test('translation replaces placeholders and falls back to English for unknown texts', () => {
  assert.equal(translate('Enable {platform} for this project', 'ru', { platform: 'ios' }), 'Включить ios для проекта')
  assert.equal(translate('Enable {platform} for this project', 'en', { platform: 'ios' }), 'Enable ios for this project')
  assert.equal(translate('{count} problems.', 'ru', { count: 3 }), 'Проблем: 3.')
  assert.equal(translate('{count} problems.', 'ru', {}), 'Проблем: {count}.')
  assert.equal(translate('Not in the dictionary', 'ru'), 'Not in the dictionary')
  assert.equal(translate('Run', 'en'), 'Run')
  for (const value of Object.values(RU)) assert.ok(value.trim().length > 0)
})
