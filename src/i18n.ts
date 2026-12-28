// Panel strings. English is the source: translations are optional and fall back to it.
// This module is the single entry point used by the panel and the log editor.
import { RU } from './i18n/ru.ts'

export type Language = 'en' | 'ru'
export type NonEnglishLanguage = Exclude<Language, 'en'>
export { RU }

type Dictionary = Readonly<Record<string, string>>
export const dictionaries: Readonly<Record<NonEnglishLanguage, Dictionary>> = { ru: RU }

export function resolveLanguage(locale: string, preference: unknown): Language {
  if (preference === 'en' || preference === 'ru') return preference
  return /^ru\b/i.test(locale ?? '') ? 'ru' : 'en'
}

/** `vars` replace `{name}` placeholders after translation. */
export function translate(text: string, language: Language, vars?: Record<string, string | number | boolean | null | undefined>): string {
  const result = language === 'en' ? text : dictionaries[language][text] ?? text
  if (!vars) return result
  return result.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match))
}

/** Return source texts missing from a dictionary. */
export function missingTranslations(texts: readonly string[], dictionary: Dictionary): string[] {
  return texts.filter((text) => !(text in dictionary))
}
