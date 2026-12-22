import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { auditArb } from './adapters/node/localizations.ts'

test('l10n.yaml selects a package-local template and ignores ARB metadata', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arb-audit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'assets', 'l10n'), { recursive: true })
  writeFileSync(join(root, 'l10n.yaml'), '\uFEFFarb-dir: assets/l10n\ntemplate-arb-file: base_en.arb\n')
  writeFileSync(join(root, 'assets/l10n/base_en.arb'), '\uFEFF' + JSON.stringify({ '@@locale': 'en', hello: 'Hello', '@hello': { description: 'Hello' }, bye: 'Bye' }))
  writeFileSync(join(root, 'assets/l10n/base_ru.arb'), JSON.stringify({ '@@locale': 'ru', hello: 'Привет', '@hello': {} }))
  writeFileSync(join(root, 'assets/l10n/base_es.arb'), '{broken')
  const result = auditArb(root)
  assert.deepEqual(result.locales.find((item) => item.locale === 'base_ru.arb').missing, ['bye'])
  assert.equal(result.locales.find((item) => item.locale === 'base_es.arb').error, 'Invalid ARB file.')
  assert.equal(result.locales[0].total, 2)
})

test('an ARB directory cannot escape the selected package', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'arb-audit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  symlinkSync(tmpdir(), join(root, 'external'))
  writeFileSync(join(root, 'l10n.yaml'), 'arb-dir: external\n')
  assert.throws(() => auditArb(root), /inside the package/)
})
