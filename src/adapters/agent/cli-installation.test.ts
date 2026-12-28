import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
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

async function nodePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'flutter-toolkit-node-'))
  const path = join(directory, 'node')
  await symlink(process.execPath, path)
  return path
}

async function runtimePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'flutter-toolkit-runtime-'))
  const path = join(directory, 'orca-runtime')
  await writeFile(path, '#!/bin/sh\necho orca-runtime >&2\nexit 1\n', {
    mode: 0o755,
  })
  await chmod(path, 0o755)
  return path
}

async function fakeNode(output: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'flutter-toolkit-fake-node-'))
  const path = join(directory, 'node')
  await writeFile(path, `#!/bin/sh\nprintf '%s' '${output}'\n`, {
    mode: 0o755,
  })
  await chmod(path, 0o755)
  return path
}

test('installs only the allowlisted CLI runtime into an isolated home and survives source removal', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter toolkit home '))
  const source = await copiedSource()
  const node = await nodePath()
  const installation = createCliInstallation({
    home: () => home,
    sourceRoot: source,
    env: { ...process.env, HOME: home, PATH: join(node, '..') },
    workerRuntime: await runtimePath(),
  })
  try {
    assert.deepEqual(installation.runtimeFiles, CLI_RUNTIME_FILES)
    const installed = await installation.install()
    assert.equal(installed.status.state, 'installed')
    const command = join(home, '.local/bin/flutter-toolkit')
    const result = await exec(command, ['--version'], {
      env: { ...process.env, HOME: home, PATH: '' },
    })
    assert.match(result.stdout, /flutter-toolkit 1\.9\.0/)
    await rm(source, { recursive: true, force: true })
    assert.equal((await installation.inspect()).state, 'installed')
  } finally {
    await rm(source, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('worker runtime is skipped when PATH contains a usable Node.js', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter-toolkit-runtime-'))
  const source = await copiedSource()
  const node = await nodePath()
  const runtime = await runtimePath()
  const installation = createCliInstallation({
    home: () => home,
    sourceRoot: source,
    workerRuntime: runtime,
    env: { HOME: home, PATH: join(node, '..') },
  })
  try {
    const installed = await installation.install()
    const wrapper = await readFile(join(home, '.local/bin/flutter-toolkit'), 'utf8')
    assert.match(wrapper, new RegExp(`exec '${node.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}'`))
    assert.equal(installed.status.state, 'installed')
    const result = await exec(join(home, '.local/bin/flutter-toolkit'), ['--version'], { env: { HOME: home, PATH: '' } })
    assert.match(result.stdout, /flutter-toolkit 1\.9\.0/)
  } finally {
    await rm(source, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('reports damaged installs, detects incompatible Node.js and supports repeat installation', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter-toolkit-damaged-'))
  const source = await copiedSource()
  const node = await nodePath()
  const env = { ...process.env, HOME: home, PATH: join(node, '..') }
  const installation = createCliInstallation({
    home: () => home,
    sourceRoot: source,
    env,
    workerRuntime: await runtimePath(),
  })
  try {
    await installation.install()
    await rm(join(home, '.flutter-toolkit/cli/1.9.0/src'), {
      recursive: true,
      force: true,
    })
    assert.equal((await installation.inspect()).state, 'damaged')
    const incompatible = createCliInstallation({
      home: () => home,
      sourceRoot: source,
      env,
      node: async () => ({
        available: false,
        version: 'v20.0.0',
        reason: 'Node.js 22.6 or newer with TypeScript stripping is required.',
      }),
    })
    assert.equal((await incompatible.inspect()).state, 'node-unavailable')
    await assert.rejects(incompatible.install(), /Node.js 22\.6/)
  } finally {
    await rm(source, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('skips incompatible and non-Node candidates and reports a safe diagnostic when none work', async () => {
  const home = await mkdtemp(join(tmpdir(), 'flutter-toolkit-node-selection-'))
  const oldNode = await fakeNode('v20.0.0')
  const notNode = await fakeNode('not-node')
  const runtime = await runtimePath()
  const noNode = createCliInstallation({
    home: () => home,
    env: { PATH: '/private/path-that-must-not-leak' },
    workerRuntime: runtime,
    standardNodePaths: [],
    platform: process.platform,
  })
  try {
    const unavailable = await noNode.inspect()
    assert.equal(unavailable.state, 'node-unavailable')
    assert.match(unavailable.reason ?? '', /Node\.js|runtime/)
    assert.doesNotMatch(unavailable.reason ?? '', /private\/path-that-must-not-leak/)
    const source = await copiedSource()
    const goodNode = await nodePath()
    const installation = createCliInstallation({
      home: () => home,
      sourceRoot: source,
      workerRuntime: runtime,
      env: {
        HOME: home,
        PATH: [join(oldNode, '..'), join(notNode, '..'), join(goodNode, '..')].join(':'),
      },
      standardNodePaths: [],
    })
    const result = await installation.install()
    assert.equal(result.status.state, 'installed')
    await rm(source, { recursive: true, force: true })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('install and removal never sweep unrelated files, even inside a version', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'ft-preserve-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const node = await nodePath()
  const cli = createCliInstallation({
    home: () => home,
    env: { PATH: '' },
    standardNodePaths: [node],
    platform: 'linux',
  })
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
  const installation = createCliInstallation({
    home: () => home,
    env: { ...process.env, HOME: home, PATH: bin },
    node: async () => ({ available: true, version: process.version }),
  })
  try {
    const status = await installation.inspect()
    assert.equal(status.state, 'manual')
    await assert.rejects(installation.install(), /owns/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
