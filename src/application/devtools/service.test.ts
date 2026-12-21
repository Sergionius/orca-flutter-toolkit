import assert from 'node:assert/strict'
import test from 'node:test'
import { createDevToolsService } from './service.ts'

test('devtools service reuses tooling for the same workspace and stops stale tooling', async () => {
  let starts = 0
  let stops = 0
  const tooling = (id: string) => ({ workspaceId: id, root: `/tmp/${id}`, workspaceRoot: `/tmp/${id}`, baseUrl: 'http://127.0.0.1:1/', dtdUri: 'ws://127.0.0.1:2/x', open: true, stop: () => { stops++ }, sync: async () => {} })
  let current = { id: 'one', path: '/tmp/one', workspaceRoot: '/tmp/one', dart: 'dart', flutter: 'flutter' }
  const service = createDevToolsService({
    workspace: async () => current,
    currentDevice: () => null,
    debugSessions: () => [],
    startTooling: async (ws) => { starts++; return tooling(ws.id) },
    addPids: async () => {}, openTab: async () => {}, pageUrl: (base, page) => `${base}${page}`,
    vm: async () => '', widgetTree: async () => ({ workspaceId: current.id, truncated: false, nodes: 0, root: null }),
    preview: async () => { throw new Error('not used') }, screenshot: async () => '', copyUri: async () => {}
  })
  await service.ensureTooling(); await service.ensureTooling()
  assert.equal(starts, 1)
  current = { ...current, id: 'two', path: '/tmp/two', workspaceRoot: '/tmp/two' }
  await service.ensureTooling()
  assert.equal(starts, 2)
  assert.equal(stops, 1)
  service.dispose()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(stops, 2)
})
