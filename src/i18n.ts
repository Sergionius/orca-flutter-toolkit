// Panel strings. English is the source: translations are optional and fall back to it.
// This module is the single entry point used by the panel and the log editor.
import { RU } from './i18n/ru.ts'
import { ZH_CN } from './i18n/zh-CN.ts'

export type Language = 'en' | 'ru' | 'zh-CN'
export type NonEnglishLanguage = Exclude<Language, 'en'>
export { RU, ZH_CN }

type Dictionary = Readonly<Record<string, string>>
export const dictionaries: Readonly<Record<NonEnglishLanguage, Dictionary>> = { ru: RU, 'zh-CN': ZH_CN }

export function resolveLanguage(locale: string, preference: unknown): Language {
  if (preference === 'en' || preference === 'ru' || preference === 'zh-CN') return preference
  const normalized = String(locale ?? '').replaceAll('_', '-').toLowerCase()
  if (/^ru(?:-|$)/.test(normalized)) return 'ru'
  if (/^zh-hans(?:-|$)/.test(normalized) || /^zh-cn(?:-|$)/.test(normalized)) return 'zh-CN'
  return 'en'
}

/** `vars` replace `{name}` placeholders after translation. */
export function translate(text: string, language: Language, vars?: Record<string, string | number | boolean | null | undefined>): string {
  const dictionary = language === 'en' ? undefined : dictionaries[language]
  const result = dictionary && Object.hasOwn(dictionary, text) ? dictionary[text] : text
  if (!vars) return result
  return result.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) => (Object.hasOwn(vars, key) ? String(vars[key]) : match))
}

/** Return source texts missing from a dictionary. */
export function missingTranslations(texts: readonly string[], dictionary: Dictionary): string[] {
  return texts.filter((text) => !Object.hasOwn(dictionary, text))
}
