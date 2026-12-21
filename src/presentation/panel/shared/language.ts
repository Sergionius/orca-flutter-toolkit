import { translate, type Language } from '../../../i18n.ts'

export function text(language: Language, value: string, vars?: Record<string, string | number | boolean | null | undefined>): string {
  return translate(value, language, vars)
}
