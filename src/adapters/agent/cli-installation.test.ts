import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { CLI_RUNTIME_FILES, createCliInstallation } from './cli-installation.ts'

const exec = promisify(execFile)

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'flutter toolkit node-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const command = join(home, '.local/bin/flutter-toolkit')
  const node = join(root, 'bin/node')
  await mkdir(dirname(node))
  await symlink(process.execPath, node)
  const workerRuntime = join(root, 'orca-runtime')
  await writeFile(workerRuntime, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const env = { HOME: home, PATH: dirname(node) }
  const options = { home: () => home, env, workerRuntime, standardNodePaths: [] as string[] }
  return { root, home, command, node, options }
}

async function fakeNode(root: string, name: string, output: string): Promise<string> {
  const path = join(root, name, 'node')
  await mkdir(dirname(path))
  await writeFile(path, `#!/bin/sh\nprintf '%s' '${output}'\n`, { mode: 0o755 })
  return path
}

test('installs only the allowlisted CLI runtime and runs without PATH or the source checkout', async (t) => {
  const { root, home, command, options } = await fixture(t)
  const source = join(root, 'source')
  for (const file of CLI_RUNTIME_FILES) {
    const destination = join(source, file)
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(new URL(`../../../${file}`, import.meta.url), destination)
  }
  const installation = createCliInstallation({ ...options, sourceRoot: source })
  assert.deepEqual(installation.runtimeFiles, CLI_RUNTIME_FILES)
  assert.equal((await installation.install()).status.state, 'installed')
  await rm(source, { recursive: true })
  const result = await exec(command, ['--version'], { env: { HOME: home, PATH: '' } })
  assert.equal(result.stdout.trim(), `flutter-toolkit ${installation.version}`)
  assert.equal((await installation.inspect()).state, 'installed')
})

test('rejects Bun even when it reports a compatible Node version, then falls back to PATH', async (t) => {
  const { root, node, command, options } = await fixture(t)
  const bun = await fakeNode(root, 'bun', JSON.stringify({ name: 'node', version: 'v26.3.0', bun: '1.4.2' }))
  const onlyBun = createCliInstallation({ ...options, workerRuntime: bun, env: { PATH: '' } })
  assert.equal((await onlyBun.inspect()).state, 'node-unavailable')
  await assert.rejects(onlyBun.install(), /Node.js 22\.6/)
  await assert.rejects(readFile(command), { code: 'ENOENT' })
  const installation = createCliInstallation({ ...options, workerRuntime: bun })
  assert.equal((await installation.install()).status.node.version, process.version)
  assert.ok((await readFile(command, 'utf8')).includes(`exec '${node}' `))
})

test('falls back to the supplied standard path with an unusable worker and empty PATH', async (t) => {
  const { home, command, node, options } = await fixture(t)
  const env = { HOME: home, PATH: '' }
  const installation = createCliInstallation({ ...options, env, standardNodePaths: [node] })
  assert.equal((await installation.inspect()).node.version, process.version)
  assert.equal((await installation.install()).status.state, 'installed')
  assert.ok((await readFile(command, 'utf8')).includes(`exec '${node}' `))
  assert.equal((await exec(command, ['--version'], { env })).stdout.trim(), `flutter-toolkit ${installation.version}`)
})

test('skips incompatible and non-Node candidates without leaking PATH in diagnostics', async (t) => {
  const { root, node, options } = await fixture(t)
  const old = await fakeNode(root, 'old', JSON.stringify({ name: 'node', version: 'v22.5.0' }))
  const other = await fakeNode(root, 'other', JSON.stringify({ name: 'other', version: 'v24.0.0' }))
  const plain = await fakeNode(root, 'plain', 'v24.0.0')
  const env = { PATH: [old, other, plain].map(dirname).join(delimiter) }
  const installation = createCliInstallation({ ...options, env })
  const unavailable = await installation.inspect()
  assert.equal(unavailable.state, 'node-unavailable')
  assert.ok(!unavailable.reason?.includes(root))
  await assert.rejects(installation.install(), /Node.js 22\.6/)
  env.PATH += delimiter + dirname(node)
  assert.equal((await installation.inspect()).node.version, process.version)
})

test('a lost Node between diagnostics and install does not publish a wrapper', async (t) => {
  const { node, command, options } = await fixture(t)
  const installation = createCliInstallation(options)
  assert.equal((await installation.inspect()).state, 'absent')
  await rm(node)
  await assert.rejects(installation.install(), /Node.js 22\.6/)
  await assert.rejects(readFile(command), { code: 'ENOENT' })
})

test('reports damaged installs and supports repeat installation', async (t) => {
  const { home, options } = await fixture(t)
  const installation = createCliInstallation(options)
  await installation.install()
  await rm(join(home, '.flutter-toolkit/cli', installation.version, 'src'), { recursive: true })
  assert.equal((await installation.inspect()).state, 'damaged')
  assert.equal((await installation.install()).status.state, 'installed')
})

test('install and removal never sweep unrelated files, even inside a version', async (t) => {
  const { home, options } = await fixture(t)
  const cli = createCliInstallation(options)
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

test('does not replace a manual symlink or an unrelated command', async (t) => {
  const { command, options } = await fixture(t)
  await mkdir(dirname(command), { recursive: true })
  await symlink('/tmp/manual-flutter-toolkit', command)
  const installation = createCliInstallation(options)
  assert.equal((await installation.inspect()).state, 'manual')
  await assert.rejects(installation.install(), /owns/)
  assert.equal(await readlink(command), '/tmp/manual-flutter-toolkit')
  await rm(command)
  await writeFile(command, 'keep')
  assert.equal((await installation.inspect()).state, 'conflict')
  await assert.rejects(installation.install(), /owns/)
  await assert.rejects(installation.remove(), /owns/)
  assert.equal(await readFile(command, 'utf8'), 'keep')
})
