import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DISPOSE_GROUP, SUMMARY_TREE, TREE_READY, fetchWidgetTree, normalizeTree, parseTreeJson, sourceOf, widgetName } from './adapters/devtools/widgets.ts'

// Recorded verbatim from a live app on Flutter 3.50.1: the VM service wraps the tree in {"result": …}.
const liveTree = readFileSync(new URL('./widgets.tree.fixture.json', import.meta.url), 'utf8')

const sample = (name, file, line, children = []) => ({
  type: name,
  creationLocation: file ? { file, line, column: 9, name } : undefined,
  children
})

test('parseTreeJson accepts the JSON string and object shapes of inspector answers', () => {
  const tree = { type: 'Root', children: [] }
  assert.deepEqual(parseTreeJson(JSON.stringify(tree)), tree)
  assert.deepEqual(parseTreeJson(tree), tree)
  assert.equal(parseTreeJson('not json'), null)
  assert.equal(parseTreeJson(''), null)
  assert.equal(parseTreeJson('[]'), null)
  assert.equal(parseTreeJson(42), null)
  assert.equal(parseTreeJson(null), null)
})

test('creation locations become workspace-openable absolute paths', () => {
  const uri = pathToFileURL('/proj/lib/main.dart').href
  const source = sourceOf({ file: uri, line: 12, column: 5 })
  assert.equal(source.file, fileURLToPath(uri))
  assert.equal(source.line, 12)
  assert.equal(source.column, 5)
  // Absolute paths pass through untouched; broken URIs and null bytes are refused.
  assert.deepEqual(sourceOf({ file: '/proj/lib/a.dart', line: 3 }), { file: '/proj/lib/a.dart', line: 3, column: null })
  assert.equal(sourceOf({ file: 'file:///proj/\0evil.dart', line: 1 }), null)
  assert.equal(sourceOf({ file: 'file://\x01nope', line: 1 }), null)
  assert.equal(sourceOf({ line: 1 }), null)
  assert.equal(sourceOf(null), null)
  // Fractional or negative "lines" from a malformed app are dropped, not trusted.
  assert.equal(sourceOf({ file: uri, line: 1.5, column: -2 }).line, null)
  assert.equal(sourceOf({ file: uri, line: 1.5, column: -2 }).column, null)
  // Percent-escaped file URIs (non-ASCII project paths arrive this way from Flutter) decode to
  // openable paths.
  const escaped = sourceOf({ file: 'file:///proj/lib/%D0%B1%D0%BB%D0%BE%D0%BA/main.dart', line: 4, column: 2 })
  assert.equal(escaped.file, '/proj/lib/блок/main.dart')
  assert.equal(escaped.line, 4)
  // Undecodable escape sequences are refused instead of inventing a path.
  assert.equal(sourceOf({ file: 'file:///proj/%ZZbroken.dart', line: 1 }), null)
})

test('widget names prefer the creation location, then the runtime type', () => {
  assert.equal(widgetName({ creationLocation: { name: 'MyCard' }, type: 'Container' }), 'MyCard')
  assert.equal(widgetName({ type: 'Text' }), 'Text')
  assert.equal(widgetName({ widgetRuntimeType: 'Column' }), 'Column')
  assert.equal(widgetName({ description: 'RenderFlex' }), 'RenderFlex')
  assert.equal(widgetName({}), 'Widget')
  assert.equal(widgetName(null), 'Widget')
  assert.equal(widgetName({ type: 'x'.repeat(200) }).length, 80)
})

test('normalizeTree bounds the tree and keeps the collected prefix when truncating', () => {
  const deep = sample('A', 'file:///proj/lib/a.dart', 1, [sample('B', null, null, [sample('C', null, null, [sample('D')])])])
  const tree = normalizeTree(deep)
  assert.equal(tree.truncated, false)
  assert.equal(tree.nodes, 4)
  assert.equal(tree.root.name, 'A')
  assert.equal(tree.root.file, fileURLToPath('file:///proj/lib/a.dart'))
  assert.equal(tree.root.children[0].children[0].children[0].name, 'D')

  const cut = normalizeTree(deep, 3)
  assert.equal(cut.truncated, true)
  assert.equal(cut.nodes, 3)
  assert.equal(cut.root.name, 'A')
  assert.equal(cut.root.children[0].name, 'B')
  assert.equal(cut.root.children[0].children[0].name, 'C')
  assert.equal(cut.root.children[0].children[0].children.length, 0)

  assert.equal(normalizeTree('garbage').root, null)
  assert.equal(normalizeTree(null).nodes, 0)
  const state = normalizeTree({ type: 'X', stateType: 'MyState' })
  assert.equal(state.root.state, 'MyState')
})

test('stateRuntimeType spellings and missing children do not break the tree', () => {
  const tree = normalizeTree({ widgetRuntimeType: 'Row', children: [{}, null, { description: 'Text' }] })
  assert.equal(tree.root.name, 'Row')
  assert.equal(tree.root.children.length, 2)
  assert.equal(tree.root.children[0].name, 'Widget')
  assert.equal(tree.root.children[1].name, 'Text')
})

test('a tree recorded from a live app unwraps, parses and finds project sources', () => {
  const wrapped = JSON.parse(liveTree)
  assert.equal(Object.keys(wrapped).join(','), 'result')
  for (const raw of [wrapped, liveTree]) {
    const tree = normalizeTree(raw)
    assert.equal(tree.truncated, false)
    assert.ok(tree.nodes >= 60, `expected the real tree size, got ${tree.nodes}`)
    assert.equal(tree.root.name, 'RootWidget')
    assert.ok(JSON.stringify(tree.root).includes('main.dart'), 'the app source is in the tree')
  }
  const tree = normalizeTree(JSON.parse(liveTree))
  // The fixture records a temporary project; only project files may later open in the editor.
  const project = tree.root.children.find((node) => node.file?.endsWith('/lib/main.dart'))
  assert.ok(project, 'MainApp node found')
  assert.equal(project.line, 4)
})

// A scripted VM service client: one connection, the same JSON-RPC shape as vm.ts uses.
function fakeClient(handlers) {
  const calls = []
  return {
    calls,
    call: (method, params) => {
      calls.push({ method, params })
      const handler = handlers[method]
      if (!handler) throw new Error(`${method}: no scripted answer`)
      return Promise.resolve(handler(params))
    },
    close: () => {}
  }
}

const connected = (client) => async () => client
const UI_ISOLATE = { extensionRPCs: [SUMMARY_TREE, TREE_READY] }

test('fetchWidgetTree checks readiness, parses the tree and disposes its object group', async () => {
  const tree = { type: 'Root', children: [{ type: 'Text', creationLocation: { file: 'file:///proj/lib/main.dart', line: 7 } }] }
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'i1' }, { id: 'i2' }] }),
    getIsolate: ({ isolateId }) => (isolateId === 'i1' ? UI_ISOLATE : { extensionRPCs: [] }),
    // The live answer shape: {"result": true} and {"result": …tree}, parameter name objectGroup.
    [TREE_READY]: ({ objectGroup }) => ({ result: true, objectGroup }),
    [SUMMARY_TREE]: ({ objectGroup }) => ({ result: JSON.parse(JSON.stringify(tree)), objectGroup }),
    [DISPOSE_GROUP]: () => ({})
  })
  const result = await fetchWidgetTree('ws://127.0.0.1:1/ws', { connect: connected(client) })
  assert.equal(result.truncated, false)
  assert.equal(result.root.name, 'Root')
  assert.equal(result.root.children[0].file, fileURLToPath('file:///proj/lib/main.dart'))
  assert.match(result.groupName, /^oft-/)
  const ready = client.calls.find(({ method }) => method === TREE_READY)
  assert.match(ready.params.objectGroup, /^oft-/)
  const fetch = client.calls.find(({ method }) => method === SUMMARY_TREE)
  assert.equal(fetch.params.objectGroup, ready.params.objectGroup)
  const dispose = client.calls.find(({ method }) => method === DISPOSE_GROUP)
  assert.equal(dispose.params.objectGroup, result.groupName)
  assert.equal(dispose.params.isolateId, 'i1')
})

test('fetchWidgetTree refuses a tree that is not ready yet and still disposes the group', async () => {
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'i1' }] }),
    getIsolate: () => UI_ISOLATE,
    [TREE_READY]: () => ({ result: false }),
    [DISPOSE_GROUP]: () => ({})
  })
  await assert.rejects(fetchWidgetTree('ws://127.0.0.1:1/ws', { connect: connected(client) }), /not ready/)
  assert.ok(client.calls.some(({ method }) => method === DISPOSE_GROUP))
})

test('fetchWidgetTree explains when the app does not expose the inspector', async () => {
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'i1' }] }),
    getIsolate: () => ({ extensionRPCs: [] })
  })
  await assert.rejects(fetchWidgetTree('ws://127.0.0.1:1/ws', { connect: connected(client) }), /debug or profile/)
  assert.ok(!client.calls.some(({ method }) => method === DISPOSE_GROUP))
})

test('fetchWidgetTree rejects an empty tree instead of showing nothing', async () => {
  const client = fakeClient({
    getVM: () => ({ isolates: [{ id: 'i1' }] }),
    getIsolate: () => UI_ISOLATE,
    [TREE_READY]: () => true,
    [SUMMARY_TREE]: () => 'null',
    [DISPOSE_GROUP]: () => ({})
  })
  await assert.rejects(fetchWidgetTree('ws://127.0.0.1:1/ws', { connect: connected(client) }), /empty/)
})

test('a hung VM service answer times out instead of blocking the panel', async () => {
  const client = fakeClient({
    getVM: () => new Promise(() => {}),
    getIsolate: () => UI_ISOLATE,
    [TREE_READY]: () => true,
    [SUMMARY_TREE]: () => ({}),
    [DISPOSE_GROUP]: () => ({})
  })
  await assert.rejects(fetchWidgetTree('ws://127.0.0.1:1/ws', { timeout: 20, connect: connected(client) }), /timed out/)
})
