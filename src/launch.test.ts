import assert from 'node:assert/strict'
import { test } from 'node:test'
import { launchConfigurations, normalizeConfiguration, parseJsonc, shellQuote, stripJsonc, updateLaunchDocument } from './domain/configuration/document.ts'
import { configuredDevice, validDeviceId } from './domain/configuration/launch.ts'

const LAUNCH = `{
  // Per-environment entries, like mobile-indigo's .vscode/launch.json
  "version": "0.2.0",
  "configurations": [
    {
      "type": "dart",
      "request": "launch",
      "name": "uat",
      "preLaunchTask": "setup_uat_env",
      "args": ["--flavor", "uat", "--no-dds"],
    },
    { "type": "dart", "request": "launch", "name": "dev", "args": ["--flavor", "dev"] },
    { "type": "node", "request": "launch", "name": "not dart" },
  ],
}`

const TASKS = `{
  "version": "2.0.0",
  "tasks": [
    { "label": "setup_uat_env", "type": "shell", "command": "./setup_env.sh uat" },
    { "label": "no command", "type": "npm" },
  ],
}`

test('stripJsonc keeps commas inside strings and drops the trailing ones', () => {
  assert.equal(stripJsonc('{"a": "x, }", "b": [1, 2,],}'), '{"a": "x, }", "b": [1, 2]}')
  assert.equal(stripJsonc('// comment\n{"a": /* block */ 1}'), '\n{"a":  1}')
})

test('launchConfigurations keeps the dart entries and resolves their preLaunchTask command', () => {
  const list = launchConfigurations(LAUNCH, TASKS)
  assert.deepEqual(
    list.map((c) => [c.name, c.args, c.preLaunchTask, c.preCommand]),
    [
      ['uat', ['--flavor', 'uat', '--no-dds'], 'setup_uat_env', './setup_env.sh uat'],
      ['dev', ['--flavor', 'dev'], null, null]
    ]
  )
})

test('launchConfigurations accepts missing files, a missing task list and a task without a shell command', () => {
  assert.deepEqual(launchConfigurations(null, null), [])
  assert.deepEqual(launchConfigurations('{"configurations": [{"type": "flutter", "name": "x", "preLaunchTask": "t"}]}', null), [
    { name: 'x', args: [], preLaunchTask: 't', preCommand: null }
  ])
  assert.equal(launchConfigurations(LAUNCH, JSON.stringify({ tasks: [{ label: 'setup_uat_env', type: 'npm' }] }))[0].preCommand, null)
})

test('task arguments are quoted separately from the trusted task command', () => {
  const tasks = { tasks: [{ label: 'setup_uat_env', command: './setup', args: ['a b', 'uat'] }] }
  assert.equal(launchConfigurations(LAUNCH, JSON.stringify(tasks))[0].preCommand, "./setup 'a b' uat")
})

test('updateLaunchDocument creates, replaces and removes entries and keeps what the editor does not show', () => {
  const created = updateLaunchDocument(null, { configuration: { name: 'Dev', program: 'lib/main.dart', flutterMode: 'debug', toolArgs: ['--flavor', 'dev'], env: { A: '1', EMPTY: '' } } })
  assert.deepEqual(JSON.parse(created.text), {
    version: '0.2.0',
    configurations: [{ type: 'dart', name: 'Dev', request: 'launch', program: 'lib/main.dart', flutterMode: 'debug', toolArgs: ['--flavor', 'dev'], env: { A: '1', EMPTY: '' } }]
  })
  assert.equal(created.created, true)
  assert.equal(created.jsonc, false)
  assert.equal(created.count, 1)
  assert.ok(created.text.endsWith('\n}\n'), 'the file ends with a newline')

  const original = [
    '{',
    '    "version": "0.2.0",',
    '    "configurations": [',
    '        { "name": "Dev", "type": "dart", "console": "debugConsole", "program": "lib/main.dart", "cwd": "old", "custom": 1 },',
    '        { "name": "Other", "type": "node" }',
    '    ]',
    '}'
  ].join('\n')
  const replaced = updateLaunchDocument(original, { originalName: 'Dev', configuration: { name: 'Dev prod', request: 'attach', deviceId: 'iphone', env: {} } })
  assert.deepEqual(JSON.parse(replaced.text).configurations, [
    { name: 'Dev prod', type: 'dart', console: 'debugConsole', custom: 1, request: 'attach', deviceId: 'iphone' },
    { name: 'Other', type: 'node' }
  ])
  assert.ok(replaced.text.includes('\n    "version": "0.2.0",\n'), 'the indentation of the file is kept')
  assert.equal(replaced.created, false)
  assert.equal(replaced.count, 2)
  const removed = updateLaunchDocument(original, { originalName: 'Dev', remove: true })
  assert.deepEqual(JSON.parse(removed.text).configurations, [{ name: 'Other', type: 'node' }])
  assert.throws(() => updateLaunchDocument(original, { originalName: 'Nope', remove: true }), /not found: Nope/)
  assert.throws(() => updateLaunchDocument(original, { configuration: { name: 'Other' } }), /already exists/)
  assert.throws(() => updateLaunchDocument(original, { originalName: 'Dev', configuration: { name: 'Other' } }), /already exists/)
  assert.throws(() => updateLaunchDocument('[1]', { configuration: { name: 'X' } }), /JSON object/)
})

test('a file with comments or trailing commas is reported, and only then rewritten as plain JSON', () => {
  const commented = '{\n  // environments\n  "configurations": [{ "type": "dart", "name": "dev", "args": ["--flavor", "dev"], }]\n}'
  const result = updateLaunchDocument(commented, { originalName: 'dev', configuration: { name: 'dev' } })
  assert.equal(result.jsonc, true)
  assert.equal(result.created, false)
  assert.deepEqual(JSON.parse(result.text), { version: '0.2.0', configurations: [{ name: 'dev', type: 'dart', request: 'launch' }] })
  assert.equal(updateLaunchDocument('{ "configurations": [] }', { configuration: { name: 'x' } }).jsonc, false)
  const tabs = updateLaunchDocument('{\n\t"version": "0.2.0",\n\t"configurations": []\n}', { configuration: { name: 'x' } })
  assert.ok(tabs.text.includes('\n\t"configurations"'))
})

test('normalizeConfiguration refuses what Run could not start', () => {
  assert.throws(() => normalizeConfiguration(null), /must be an object/)
  assert.throws(() => normalizeConfiguration({ name: '  ' }), /Name is required/)
  assert.throws(() => normalizeConfiguration({ name: 'a'.repeat(121) }), /too long/)
  assert.throws(() => normalizeConfiguration({ name: 'a', program: '../outside.dart' }), /inside the project/)
  assert.throws(() => normalizeConfiguration({ name: 'a', cwd: '/tmp' }), /inside the project/)
  assert.throws(() => normalizeConfiguration({ name: 'a', request: 'x' }), /launch or attach/)
  assert.throws(() => normalizeConfiguration({ name: 'a', flutterMode: 'fast' }), /debug, profile or release/)
  assert.throws(() => normalizeConfiguration({ name: 'a', deviceId: 'two words' }), /invalid characters/)
  assert.throws(() => normalizeConfiguration({ name: 'a', toolArgs: '--flavor dev' }), /one item per line/)
  assert.throws(() => normalizeConfiguration({ name: 'a', toolArgs: ['--no-machine'] }), /must not contain --machine/)
  assert.throws(() => normalizeConfiguration({ name: 'a', args: ['--flavor', 'dev', '--machine=xyz'] }), /must not contain --machine/)
  assert.throws(() => normalizeConfiguration({ name: 'a', args: ['ok', 3] }), /must contain text only/)
  assert.throws(() => normalizeConfiguration({ name: 'a', env: { '1bad': 'x' } }), /Fix or remove the line/)
  assert.deepEqual(parseJsonc('\uFEFF{ "a": 1, }'), { a: 1 })
  assert.equal(updateLaunchDocument('\uFEFF{ "configurations": [] }', { configuration: { name: 'x' } }).text.startsWith('\uFEFF'), false)
  assert.throws(() => normalizeConfiguration({ name: 'a', args: ['ok', 'two\nlines'] }), /one line/)
  assert.throws(() => normalizeConfiguration({ name: 'a', env: { '1bad': 'x' } }), /variable name/)
  assert.throws(() => normalizeConfiguration({ name: 'a', env: ['A=1'] }), /KEY=value/)
  assert.deepEqual(normalizeConfiguration({ name: ' Dev ', program: '', cwd: undefined, deviceId: null, flutterMode: '', env: {} }), { name: 'Dev', request: 'launch' })
  assert.deepEqual(normalizeConfiguration({ name: 'Dev', request: 'attach', program: ' lib/main.dart ', preLaunchTask: ' gen ' }), { name: 'Dev', request: 'attach', program: 'lib/main.dart', preLaunchTask: 'gen' })
})
