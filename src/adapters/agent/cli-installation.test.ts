import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { CLI_RUNTIME_FILES, createCliInstallation } from './cli-installation.ts'

const exec = promisify(execFile)

async function copiedSource(): Promise<string> {
  const source = await mkdtemp(join(tmpdir(), 'flutter-toolkit-plugin-'))
  for (const file of CLI_RUNTIME_FILES) {
    const destination = join(source, file)
    await mkdir(join(destination, '..'), { recursive: true })
    const original = new URL(`../../../${file}`, import.meta.url)
    await copyFile(original, destination)
  }
  return source
}

test('installs only the allowlisted CLI runtime into an isolated home and survives source removal', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter toolkit home '))
  const source = await copiedSource()
  const installation = createCliInstallation({ home: () => home, sourceRoot: source, env: { ...process.env, HOME: home, PATH: '' } })
  try {
    assert.deepEqual(installation.runtimeFiles, CLI_RUNTIME_FILES)
    const installed = await installation.install()
    assert.equal(installed.status.state, 'installed')
    const command = join(home, '.local/bin/flutter-toolkit')
    const result = await exec(command, ['--version'], { env: { ...process.env, HOME: home, PATH: '' } })
    assert.match(result.stdout, /flutter-toolkit 1\.8\.1/)
    await rm(source, { recursive: true, force: true })
    assert.equal((await installation.inspect()).state, 'installed')
  } finally {
    await rm(source, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('reports damaged installs, detects incompatible Node.js and supports repeat installation', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter-toolkit-damaged-'))
  const source = await copiedSource()
  const env = { ...process.env, HOME: home, PATH: '' }
  const installation = createCliInstallation({ home: () => home, sourceRoot: source, env })
  try {
    await installation.install()
    await rm(join(home, '.flutter-toolkit/cli/1.8.1/src'), { recursive: true, force: true })
    assert.equal((await installation.inspect()).state, 'damaged')
    const incompatible = createCliInstallation({ home: () => home, sourceRoot: source, env, node: async () => ({ available: false, version: 'v20.0.0', reason: 'Node.js 22.6 or newer with TypeScript stripping is required.' }) })
    assert.equal((await incompatible.inspect()).state, 'node-unavailable')
    await assert.rejects(incompatible.install(), /Node.js 22\.6/)
  } finally {
    await rm(source, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('install and removal never sweep unrelated files, even inside a version', async t => {
  const home = await mkdtemp(join(tmpdir(), 'ft-preserve-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const cli = createCliInstallation({ home: () => home, env: { PATH: '' } })
  const root = join(home, '.flutter-toolkit/cli')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'mine'), 'keep')
  await cli.install()
  await cli.install()
  assert.equal(await readFile(join(root, 'mine'), 'utf8'), 'keep')
  const extra = join(root, cli.version, 'mine')
  await writeFile(extra, 'keep')
  await assert.rejects(cli.install(), /Unrecognised/)
  await assert.rejects(cli.remove(), /Unrecognised/)
  assert.equal(await readFile(extra, 'utf8'), 'keep')
})

test('does not replace a manual symlink or an unrelated command', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter-toolkit-conflict-'))
  const bin = join(home, '.local/bin')
  await mkdir(bin, { recursive: true })
  await symlink('/tmp/manual-flutter-toolkit', join(bin, 'flutter-toolkit'))
  const installation = createCliInstallation({ home: () => home, env: { ...process.env, HOME: home, PATH: bin } })
  try {
    const status = await installation.inspect()
    assert.equal(status.state, 'manual')
    await assert.rejects(installation.install(), /owns/)
  } finally { await rm(home, { recursive: true, force: true }) }
})
