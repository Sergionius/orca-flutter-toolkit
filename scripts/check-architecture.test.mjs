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

function errors(files) {
  const root = fixture(files)
  try { return checkArchitecture(root).join('\n') } finally { rmSync(root, { recursive: true, force: true }) }
}

test('accepts production entrypoints, relative files, index modules, type imports, re-exports and dynamic imports', () => {
  const root = fixture({
    'main.ts': "import { createApplication } from './src/composition.ts'\nvoid createApplication\n",
    'bin/flutter-toolkit.ts': "import { resolve } from 'node:path'\nimport { helper } from '../src/adapters/agent/server.ts'\nvoid resolve(helper)\n",
    'src/composition.ts': "import type { Port } from './application/ports.ts'\nimport { value } from './worker.ts'\nexport const app = value as unknown as Port\n",
    'src/application/ports.ts': 'export interface Port { value: unknown }\n',
    'src/panel.tsx': "import type { Item } from './contracts/item.ts'\nimport { value } from './domain/value.ts'\nimport { form } from './domain/configuration/form.ts'\nexport const panel = value + form as unknown as Item\n",
    'src/contracts/item.ts': 'export interface Item { name: string }\n',
    'src/domain/nested/index.ts': 'export const value = 1\n',
    'src/domain/value.ts': "import { value } from './nested'\nexport const answer = value\n",
    'src/domain/configuration/form.ts': 'export const form = 1\n',
    'src/application/service.ts': [
      "import { answer } from '../domain/value'",
      "import type { Item } from '../contracts/item.ts'",
      "export async function load(): Promise<Item> { return { name: String(answer) } }",
      "void import('../domain/value.ts')",
    ].join('\n'),
    'src/worker.ts': 'export const value = 1\n',
    'src/adapters/agent/server.ts': 'export const helper = 1\n',
  })
  try { assert.deepEqual(checkArchitecture(root), []) } finally { rmSync(root, { recursive: true, force: true }) }
})

test('rejects the four panel/worker boundary bypasses and reports locations', () => {
  const result = errors({
    'src/panel.tsx': "import { adapter } from './adapters/fs.ts'\nimport { worker } from './worker.ts'\nimport { service } from './application/service.ts'\nexport const panel = adapter + worker + service\n",
    'src/presentation/panel/view.tsx': "import { adapter } from '../../adapters/fs.ts'\nexport const view = adapter\n",
    'src/presentation/worker/editor.ts': "import type { View } from '../panel/view.tsx'\nexport const editor = null as unknown as View\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
    'src/worker.ts': 'export const worker = 1\n',
    'src/application/service.ts': 'export const service = 1\n',
  })
  assert.match(result, /src\/panel\.tsx:\d+:\d+ panel may not import adapters directly/)
  assert.match(result, /panel may not import worker/)
  assert.match(result, /panel may not import application/)
  assert.match(result, /worker presentation may not import panel/)
})

test('rejects transitive, infrastructure, unresolved and cyclic production dependencies', () => {
  const result = errors({
    'src/domain/bridge.ts': "import { service } from '../application/service.ts'\nexport const result = service\n",
    'src/application/service.ts': "import { fs } from '../adapters/fs.ts'\nexport const value = fs\n",
    'src/adapters/fs.ts': "import { missing } from './missing.ts'\nimport { other } from './other.ts'\nexport const fs = missing + other\n",
    'src/adapters/other.ts': "import { fs } from './fs.ts'\nexport const other = fs\n",
    'src/application/node.ts': "import fs from 'node:fs'\nexport const value = process.pid + Number(fs)\n",
  })
  assert.match(result, /domain may not import application/)
  assert.match(result, /dependency chain reaches application/)
  assert.match(result, /unresolved internal dependency \.\/missing\.ts/)
  assert.match(result, /cyclic dependency/)
  assert.match(result, /infrastructure import node:fs/)
  assert.match(result, /infrastructure global process/)
})

test('preserves contracts checks and excludes only test, support, declaration and check files', () => {
  const result = errors({
    'src/contracts/bad.ts': 'export interface Bad { created: Date }\nexport const runtime = 1\n',
    'src/orca-ambient.d.ts': 'declare const process: unknown\n',
    'src/real.test-support.ts': "import fs from 'node:fs'\nexport const support = fs\n",
    'src/special.check.ts': "import fs from 'node:fs'\nexport const check = fs\n",
    'src/real-production.ts': "import { value } from './missing.ts'\nexport const result = value\n",
  })
  assert.match(result, /contracts may contain only type\/interface declarations/)
  assert.match(result, /non-serializable.*Date/)
  assert.match(result, /real-production\.ts.*unresolved internal dependency/)
  assert.doesNotMatch(result, /real\.test-support\.ts/)
  assert.doesNotMatch(result, /special\.check\.ts/)
})

test('accepts static require and rejects node imports in clean and UI layers', () => {
  const result = errors({
    'src/domain/node.ts': "const fs = require('node:fs')\nexport const value = fs\n",
    'src/presentation/panel/view.tsx': "import fs from 'node:fs'\nexport const view = fs\n",
  })
  assert.match(result, /domain\/node\.ts.*infrastructure import node:fs/)
  assert.match(result, /panel\/view\.tsx.*Node\.js import node:fs/)
})

test('rejects worker RPC requests importing adapters', () => {
  const result = errors({
    'src/presentation/worker/requests.ts': "import { adapter } from '../../adapters/fs.ts'\nexport const request = adapter\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  assert.match(result, /worker presentation may not import adapters/)
})

test('rejects panel shared requests importing worker requests', () => {
  const result = errors({
    'src/presentation/panel/shared/requests.ts': "import { request } from '../../../presentation/worker/requests.ts'\nexport const panelRequest = request\n",
    'src/presentation/worker/requests.ts': 'export const request = 1\n',
  })
  assert.match(result, /panel may not import worker-presentation/)
})

test('rejects application importing worker requests', () => {
  const result = errors({
    'src/application/service.ts': "import { request } from '../presentation/worker/requests.ts'\nexport const service = request\n",
    'src/presentation/worker/requests.ts': 'export const request = 1\n',
  })
  assert.match(result, /application may not import worker-presentation/)
})

test('rejects adapters importing worker requests', () => {
  const result = errors({
    'src/adapters/fs.ts': "import { request } from '../presentation/worker/requests.ts'\nexport const adapter = request\n",
    'src/presentation/worker/requests.ts': 'export const request = 1\n',
  })
  assert.match(result, /adapters may not import worker-presentation/)
})

test('rejects worker requests importing panel presentation', () => {
  const result = errors({
    'src/presentation/worker/requests.ts': "import { view } from '../panel/view.tsx'\nexport const request = view\n",
    'src/presentation/panel/view.tsx': 'export const view = 1\n',
  })
  assert.match(result, /worker presentation may not import panel/)
})

test('restricts shared presentation to clean shared dependencies', () => {
  const result = errors({
    'src/presentation/shared/validation.ts': [
      "import { worker } from '../worker/requests.ts'",
      "import { adapter } from '../../adapters/fs.ts'",
      "import fs from 'node:fs'",
      'export const value = worker + adapter + fs',
    ].join('\n'),
    'src/presentation/worker/requests.ts': 'export const worker = 1\n',
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  assert.match(result, /presentation\/shared may depend only on contracts or presentation\/shared/)
})

test('accepts one clean shared validator used by worker and panel', () => {
  const root = fixture({
    'src/presentation/shared/validation.ts': 'export const valid = (value: unknown) => typeof value === \'string\'\n',
    'src/presentation/worker/requests.ts': "import { valid } from '../shared/validation.ts'\nexport const request = valid\n",
    'src/presentation/panel/shared/requests.ts': "import { valid } from '../../shared/validation.ts'\nexport const panelRequest = valid\n",
  })
  try { assert.deepEqual(checkArchitecture(root), []) } finally { rmSync(root, { recursive: true, force: true }) }
})

test('rejects a panel dependency hidden behind a check file', () => {
  const result = errors({
    'src/panel.tsx': "import { view } from './presentation/panel/x.check.ts'\nexport const panel = view\n",
    'src/presentation/panel/x.check.ts': "import { adapter } from '../../adapters/fs.ts'\nexport const view = adapter\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  assert.match(result, /src\/panel\.tsx:\d+:\d+ production code may not import test, check, or support files/)
  assert.match(result, /src\/panel\.tsx:\d+:\d+ dependency chain reaches forbidden adapters through src\/adapters\/fs\.ts/)
})

test('rejects excluded test and support files in every supported suffix', () => {
  for (const suffix of ['check.tsx', 'test.ts', 'test.tsx', 'test-support.ts', 'test-support.tsx']) {
    const result = errors({
      'src/panel.tsx': `import { view } from './presentation/panel/x.${suffix}'\nexport const panel = view\n`,
      [`src/presentation/panel/x.${suffix}`]: "export { adapter as view } from '../../adapters/fs.ts'\n",
      'src/adapters/fs.ts': 'export const adapter = 1\n',
    })
    assert.match(result, /production code may not import test, check, or support files/)
    assert.match(result, /dependency chain reaches forbidden adapters/)
  }
})

test('does not inspect standalone test fixtures but inspects them once production reaches them', () => {
  const root = fixture({
    'src/panel.test.ts': "import fs from 'node:fs'\nexport const test = fs\n",
    'src/presentation/panel/x.check.ts': "import { adapter } from '../../adapters/fs.ts'\nexport const view = adapter\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  try { assert.deepEqual(checkArchitecture(root), []) } finally { rmSync(root, { recursive: true, force: true }) }

  const result = errors({
    'src/panel.tsx': "import { view } from './presentation/panel/x.check.ts'\nexport const panel = view\n",
    'src/presentation/panel/x.check.ts': "export { adapter as view } from '../../adapters/fs.ts'\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  assert.match(result, /src\/panel\.tsx.*dependency chain reaches forbidden adapters/)
})

test('allows environment declarations as type-only dependencies', () => {
  const root = fixture({
    'src/panel.tsx': "import type { OrcaAPI } from './orca-ambient.d.ts'\nexport const panel = null as unknown as OrcaAPI\n",
    'src/orca-ambient.d.ts': 'export interface OrcaAPI { panel: unknown }\n',
  })
  try { assert.deepEqual(checkArchitecture(root), []) } finally { rmSync(root, { recursive: true, force: true }) }
})

test('resolves explicit, extensionless, index and JavaScript-specifier TypeScript imports', () => {
  const root = fixture({
    'main.ts': "import { app } from './src/composition'\nexport { app }\n",
    'src/composition.ts': "import { value } from './domain/form/index.ts'\nimport { other } from './domain/other.js'\nexport const app = value + other\n",
    'src/domain/form/index.ts': 'export const value = 1\n',
    'src/domain/other.ts': 'export const other = 2\n',
  })
  try { assert.deepEqual(checkArchitecture(root), []) } finally { rmSync(root, { recursive: true, force: true }) }
})

test('distinguishes runtime and type-only imports, including mixed named bindings and export forms', () => {
  const result = errors({
    'src/domain/value.ts': 'export const value = 1\n',
    'src/domain/types.ts': 'export interface Item { value: number }\n',
    'src/domain/mixed.ts': [
      "import { type Item, value } from './types.ts'",
      "export type { Item } from './types.ts'",
      "export { value } from './value.ts'",
      "export * from './value.ts'",
      "export const result = value as unknown as Item",
    ].join('\n'),
    'src/panel.tsx': [
      "import type { Item } from './domain/types.ts'",
      "import { type Item as OtherItem, value } from './domain/mixed.ts'",
      "import('./domain/value.ts')",
      "const loaded = require('./domain/value.ts')",
      'export const panel = value as unknown as Item & OtherItem & typeof loaded',
    ].join('\n'),
  })
  assert.doesNotMatch(result, /unresolved internal dependency/)
  assert.doesNotMatch(result, /dependency chain reaches forbidden/)
})

test('reports unresolved internal imports and does not hide forbidden paths behind shared modules', () => {
  const result = errors({
    'src/panel.tsx': "import { value } from './bridge.ts'\nexport const panel = value\n",
    'src/bridge.ts': "import { value } from './missing.ts'\nimport { adapter } from './adapters/fs.ts'\nexport const result = value + adapter\n",
    'src/adapters/fs.ts': 'export const adapter = 1\n',
  })
  assert.match(result, /src\/bridge\.ts.*unresolved internal dependency \.\/missing\.ts/)
  assert.match(result, /dependency chain reaches forbidden adapters through src\/adapters\/fs\.ts/)
})

test('deduplicates entrypoints, normalizes path separators and detects runtime cycles', () => {
  const root = fixture({
    'main.ts': "import { value } from './src/composition.ts'\nexport const main = value\n",
    'src/composition.ts': "import { value } from './a.ts'\nexport const composition = value\n",
    'src/a.ts': "import { value } from './b.ts'\nexport const value = value\n",
    'src/b.ts': "import { value } from './a.ts'\nexport const value = value\n",
  })
  try {
    const result = checkArchitecture(root).join('\\n')
    assert.match(result, /src\/a\.ts -> src\/b\.ts -> src\/a\.ts cyclic dependency/)
    assert.equal(result.match(/cyclic dependency/g)?.length, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
