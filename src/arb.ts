import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'

// A read-only audit of Flutter's conventional gen-l10n layout. Custom generators are not guessed.
function configValue(text: string, key: string): string | null {
  const line = text.split(/\r?\n/).find((row) => new RegExp(`^${key}:\\s*`).test(row))
  if (!line) return null
  const value = line.slice(line.indexOf(':') + 1).trim()
  if (!value || value.startsWith('#')) return null
  const unquoted = value.match(/^(['"])(.*?)\1(?:\s*#.*)?$/)
  return unquoted ? unquoted[2] : value.split(/\s+#/)[0].trim()
}

export type ArbLocaleAudit = {
  file: string
  locale: string
  total: number
  missing: string[]
  error?: string
}

export type ArbAudit = {
  template: string | null
  locales: ArbLocaleAudit[]
  notice: string | null
}

export function auditArb(root: string): ArbAudit {
  if (!root || !statSync(root).isDirectory()) throw new Error('Select a local Flutter package first.')
  const base = realpathSync(root)
  const config = join(base, 'l10n.yaml')
  const yaml = existsSync(config) ? readFileSync(config, 'utf8').replace(/^\uFEFF/, '') : ''
  const dir = resolve(base, configValue(yaml, 'arb-dir') ?? 'lib/l10n')
  if (!existsSync(dir)) return { template: null, locales: [], notice: 'No ARB directory found.' }
  const realDir = realpathSync(dir)
  if (realDir !== base && !realDir.startsWith(base + sep)) throw new Error('ARB directory must stay inside the package.')
  const templateName = configValue(yaml, 'template-arb-file') ?? 'app_en.arb'
  if (basename(templateName) !== templateName || !templateName.endsWith('.arb')) throw new Error('Invalid template ARB file.')
  const template = join(realDir, templateName)
  if (!existsSync(template)) return { template: null, locales: [], notice: 'Template ARB file not found.' }
  function keys(path: string): string[] {
    if (!statSync(path).isFile() || realpathSync(path) !== path) throw new Error('ARB files must be regular files.')
    const data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('ARB must be a JSON object.')
    return Object.keys(data).filter((key) => !key.startsWith('@') && key !== '@@locale')
  }
  const expected = keys(template)
  const locales = readdirSync(realDir).filter((name) => name.endsWith('.arb') && name !== templateName).sort().map((name) => {
    const path = join(realDir, name)
    try {
      const available = new Set(keys(path))
      return { file: path, locale: name, total: expected.length, missing: expected.filter((key) => !available.has(key)) }
    } catch { return { file: path, locale: name, total: expected.length, missing: [], error: 'Invalid ARB file.' } }
  })
  return { template, locales, notice: null }
}
