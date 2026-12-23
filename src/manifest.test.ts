import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import activate from '../main.ts'
import { DEVTOOLS_PAGES } from './domain/devtools/pages.ts'
import { exportedPanelEntrypoints, panelActionIds, panelRpcRequests, panelUsesSharedConfigurationForm, panelUsesSharedDevToolsPages } from './panel-source.test-support.ts'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))

// Loads the worker against a fake Orca and returns what it registered.
async function load() {
  const commands = []
  const panels = []
  const hooks = []
  const orca = {
    log() {},
    events: { on: (name) => {
      assert.ok(name === 'workspace.changed' || name === 'agent.status.changed')
      return { dispose() {} }
    } },
    commands: { register: (id) => commands.push(id) },
    panels: { handle: (name) => panels.push(name), post() {} },
    hooks: { on: (event) => hooks.push(event) },
    storage: { get: async () => null, set: async () => {} },
    settings: { get: async () => undefined },
    host: { call: async () => ({}) }
  }
  await activate(orca)
  return { commands, panels, hooks }
}

test('the worker registers exactly the commands the manifest declares', async () => {
  const { commands } = await load()
  const declared = manifest.contributes.commands.map((c) => c.id)
  assert.deepEqual([...commands].sort(), [...declared].sort())
})

test('keybindings and the status bar only name declared commands', () => {
  const declared = new Set(manifest.contributes.commands.map((c) => c.id))
  for (const k of manifest.contributes.keybindings) assert.ok(declared.has(k.command), k.command)
  for (const item of manifest.contributes.statusBarItems) if (item.command) assert.ok(declared.has(item.command), item.command)
})

test('chords are unique', () => {
  const keys = manifest.contributes.keybindings.map((k) => k.key)
  assert.equal(new Set(keys).size, keys.length)
})

test('the worker handles every hook the manifest declares', async () => {
  const { hooks } = await load()
  assert.deepEqual(hooks.sort(), manifest.contributes.hooks.map((h) => h.event).sort())
})

test('the panel only calls requests the worker handles', async () => {
  const { panels } = await load()
  const requested = panelRpcRequests()
  assert.ok(requested.length > 0)
  assert.equal(new Set(panels).size, panels.length)
  for (const name of new Set(requested)) assert.ok(panels.includes(name), name)
})

test('every action id the panel triggers exists in the manifest', () => {
  const declared = new Set(manifest.contributes.commands.map((c) => c.id.replace('flutter.', '')))
  const ids = panelActionIds()
  assert.ok(ids.length > 20)
  for (const id of ids) assert.ok(declared.has(id), id)
})

test('the panel keeps the public setup and component entrypoints', () => {
  assert.deepEqual(exportedPanelEntrypoints(), { setup: true, defaultComponent: true })
})

test('the panel uses shared pure declarations for forms and DevTools pages', () => {
  assert.equal(panelUsesSharedConfigurationForm(), true)
  assert.equal(panelUsesSharedDevToolsPages(), true)
  assert.ok(DEVTOOLS_PAGES.length > 0)
})
