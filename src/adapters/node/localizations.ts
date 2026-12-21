import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { buildArbAudit, parseArbKeys, type ArbAudit, type ArbLocaleAudit } from '../../domain/quality/localizations.ts'

export type { ArbAudit, ArbLocaleAudit } from '../../domain/quality/localizations.ts'

// A read-only audit of Flutter's conventional gen-l10n layout. Custom generators are not guessed.
function configValue(text: string, key: string): string | null {
  const line = text.split(/\r?\n/).find((row) => new RegExp(`^${key}:\\s*`).test(row))
  if (!line) return null
  const value = line.slice(line.indexOf(':') + 1).trim()
  if (!value || value.startsWith('#')) return null
  const unquoted = value.match(/^(['"])(.*?)\1(?:\s*#.*)?$/)
  return unquoted ? unquoted[2] : value.split(/\s+#/)[0].trim()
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
    return parseArbKeys(readFileSync(path, 'utf8'))
  }
  const expected = keys(template)
  const sources = readdirSync(realDir).filter((name) => name.endsWith('.arb') && name !== templateName).sort().map((name) => {
    const path = join(realDir, name)
    try { return { file: path, locale: name, keys: keys(path) } }
    catch { return { file: path, locale: name, error: 'Invalid ARB file.' } }
  })
  return buildArbAudit(template, expected, sources, null)
}
