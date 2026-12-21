import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkArchitecture } from './check-architecture.mjs'

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'flutter-toolkit-architecture-'))
  for (const [relative, content] of Object.entries(files)) {
    const file = join(root, relative)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, content)
  }
  return root
}

test('accepts relative files, index modules, type imports, re-exports and dynamic imports in allowed layers', () => {
  const root = fixture({
    'src/contracts/item.ts': 'export interface Item { name: string }\n',
    'src/contracts/index.ts': "export type { Item } from './item.ts'\n",
    'src/domain/nested/index.ts': 'export const value = 1\n',
    'src/domain/value.ts': "import { value } from './nested'\nexport const answer = value\n",
    'src/application/service.ts': [
      "import { answer } from '../domain/value'",
      "import type { Item } from '../contracts/index.ts'",
      "type Loaded = Awaited<PromiseLike<Item>>",
      "export async function load(): Promise<Loaded> { return { name: String(answer) } }",
      "void import('../domain/value.ts')",
    ].join('\n'),
  })
  try {
    assert.deepEqual(checkArchitecture(root), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejects forbidden layer, infrastructure, legacy and transitive dependencies', () => {
  const root = fixture({
    'src/session.ts': 'export const legacy = 1\n',
    'src/adapters/fs.ts': "import fs from 'node:fs'\nexport { fs }\n",
    'src/domain/bridge.ts': [
      "import { service } from '../application/service.ts'",
      "import { legacy } from '../session.ts'",
      "import type { Adapter } from '../adapters/fs.ts'",
      "import { readFile } from 'fs'",
      'export const result = process.env.X ?? legacy + service + Boolean(readFile) as unknown as Adapter',
    ].join('\n'),
    'src/application/service.ts': [
      "import { fs } from '../adapters/fs.ts'",
      "import { panel } from '../presentation/panel.ts'",
      'export const value = process.pid + Number(Boolean(fs)) + Number(Boolean(panel))',
    ].join('\n'),
    'src/presentation/panel.ts': 'export const panel = true\n',
    'src/contracts/bad.ts': "import type { Stats } from 'node:fs'\nexport interface Bad { created: Date; stats: Stats }\n",
    'src/domain/ignored.test.ts': "import fs from 'node:fs'\nexport const testOnly = fs\n",
  })
  try {
    const errors = checkArchitecture(root).join('\n')
    assert.match(errors, /domain may not import application/)
    assert.match(errors, /legacy module session\.ts/)
    assert.doesNotMatch(errors, /adapters\/fs\.ts:1:1 infrastructure import node:fs/)
    assert.match(errors, /external import fs/)
    assert.match(errors, /application may not import adapters/)
    assert.match(errors, /application may not import presentation/)
    assert.match(errors, /infrastructure global process/)
    assert.match(errors, /contracts may depend only on contracts/)
    assert.match(errors, /non-serializable.*Date/)
    assert.doesNotMatch(errors, /ignored\.test\.ts/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
