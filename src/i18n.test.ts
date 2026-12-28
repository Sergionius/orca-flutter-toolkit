import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { dictionaries, missingTranslations, resolveLanguage, translate } from './i18n.ts'
import { panelTexts } from './panel-source.test-support.ts'

test('every panel text has a complete translation dictionary and no extra keys', () => {
  const texts = panelTexts()
  assert.ok(texts.length > 100)
  const known = new Set(texts)
  for (const dictionary of Object.values(dictionaries)) {
    assert.deepEqual(missingTranslations(texts, dictionary), [])
    assert.deepEqual(Object.keys(dictionary).filter((key) => !known.has(key)), [])
  }
})

test('dictionary files have no duplicate keys: a second entry would silently replace the first', () => {
  for (const file of ['i18n/ru.ts', 'i18n/zh-CN.ts']) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    const keys = [...source.matchAll(/^  ('(?:[^'\\]|\\.)*'): /gm)].map((m) => m[1])
    assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), [])
  }
})

test('the panel language follows Orca unless the setting forces one', () => {
  assert.equal(resolveLanguage('en-US', undefined), 'en')
  assert.equal(resolveLanguage('ru-RU', undefined), 'ru')
  assert.equal(resolveLanguage('zh-CN', undefined), 'zh-CN')
  assert.equal(resolveLanguage('zh-cn', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('zh_CN', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('zh-Hans', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('zh-Hans-CN', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('zh_Hans_SG', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('ZH-hANS-cn', 'auto'), 'zh-CN')
  assert.equal(resolveLanguage('zh-Hant', 'auto'), 'en')
  assert.equal(resolveLanguage('zh-TW', 'auto'), 'en')
  assert.equal(resolveLanguage('zh-HK', 'auto'), 'en')
  assert.equal(resolveLanguage('zh', 'auto'), 'en')
  assert.equal(resolveLanguage('ru', 'en'), 'en')
  assert.equal(resolveLanguage('en-US', 'ru'), 'ru')
  assert.equal(resolveLanguage('en-US', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLanguage('ru-RU', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLanguage('zh-CN', 'ru'), 'ru')
  assert.equal(resolveLanguage('zh-CN', 'en'), 'en')
  assert.equal(resolveLanguage('de-DE', 'auto'), 'en')
  assert.equal(resolveLanguage('zh-CN', 'klingon'), 'zh-CN')
  assert.equal(resolveLanguage('en-US', 'klingon'), 'en')
  assert.equal(resolveLanguage('ru-RU', true), 'ru')
})

test('translation replaces placeholders and falls back to English for unknown texts', () => {
  assert.equal(translate('Enable {platform} for this project', 'ru', { platform: 'ios' }), 'Включить ios для проекта')
  assert.equal(translate('Enable {platform} for this project', 'en', { platform: 'ios' }), 'Enable ios for this project')
  assert.equal(translate('{count} problems.', 'ru', { count: 3 }), 'Проблем: 3.')
  assert.equal(translate('{count} problems.', 'ru', {}), 'Проблем: {count}.')
  assert.equal(translate('Not in the dictionary', 'ru'), 'Not in the dictionary')
  assert.equal(translate('Enable {platform} for this project', 'zh-CN', { platform: 'iOS' }), '为此项目启用 iOS')
  assert.equal(translate('Building {target} · {mode}', 'zh-CN', { target: 'app', mode: 'debug' }), '正在构建 app · debug')
  assert.equal(translate('{count} problems.', 'zh-CN', { count: 3 }), '3 个问题。')
  assert.equal(translate('{count} problems.', 'zh-CN', {}), '{count} 个问题。')
  assert.equal(translate('Run', 'en'), 'Run')
  assert.equal(translate('Not in the dictionary', 'zh-CN'), 'Not in the dictionary')
  for (const dictionary of Object.values(dictionaries)) {
    for (const value of Object.values(dictionary)) assert.ok(value.trim().length > 0)
  }
})

test('inherited properties are not translations or placeholder values', () => {
  const keys = ['constructor', 'toString', '__proto__']
  for (const language of ['ru', 'zh-CN'] as const) {
    assert.deepEqual(missingTranslations(keys, dictionaries[language]), keys)
    for (const key of keys) assert.equal(translate(key, language, {}), key)
    assert.equal(translate('{constructor}', language, {}), '{constructor}')
  }
})

test('dictionary placeholders match their English source text', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1]).sort()
  const texts = panelTexts()
  for (const dictionary of Object.values(dictionaries)) {
    for (const text of texts) assert.deepEqual(placeholders(dictionary[text]), placeholders(text), text)
  }
})
