import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { RU, missingRussian, resolveLanguage, translate } from './i18n.ts'
import { panelTexts } from './panel-source.test-support.ts'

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
