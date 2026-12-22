export type ArbLocaleAudit = { file: string; locale: string; total: number; missing: string[]; error?: string }
export type ArbAudit = { template: string | null; locales: ArbLocaleAudit[]; notice: string | null }
export type ArbSource = { file: string; locale: string; keys: string[] } | { file: string; locale: string; error: string }

export function parseArbKeys(text: string): string[] {
  const data = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('ARB must be a JSON object.')
  return Object.keys(data as Record<string, unknown>).filter((key) => !key.startsWith('@') && key !== '@@locale')
}

export function buildArbAudit(template: string | null, templateKeys: string[], sources: ArbSource[], notice: string | null = null): ArbAudit {
  return { template, notice, locales: sources.map((source) => 'keys' in source
    ? { file: source.file, locale: source.locale, total: templateKeys.length, missing: templateKeys.filter((key) => !source.keys.includes(key)) }
    : { file: source.file, locale: source.locale, total: templateKeys.length, missing: [], error: source.error }) }
}
