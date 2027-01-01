import test from 'node:test'
import assert from 'node:assert/strict'
import { anonymizePath, jsonShape, responseKind, sanitizeNetworkRequest } from './network.ts'

test('network records keep method, host, anonymized path, status and timing only', () => {
  const value = sanitizeNetworkRequest({
    id: 'inspector-1', method: 'get', uri: 'https://api.example.com/v1/users/123/orders?token=secret',
    startTime: 1_700_000_000_000_000, endTime: 1_700_000_000_002_400,
    request: { headers: { authorization: ['Bearer secret'] }, contentLength: 0 },
    response: { statusCode: 200, headers: { 'content-type': ['application/json; charset=utf-8'], 'set-cookie': ['sid=1'] } }
  }, [0x7b, 0x22, 0x69, 0x74, 0x65, 0x6d, 0x73, 0x22, 0x3a, 0x5b, 0x7b, 0x22, 0x69, 0x64, 0x22, 0x3a, 0x31, 0x7d, 0x5d, 0x7d])
  assert.deepEqual(value, {
    method: 'GET', host: 'example.com', path: '/v1/users/:id/orders', status: 200, durationMs: 2,
    response: { kind: 'json', shape: { items: [{ id: 'number' }] }, contentType: 'application/json; charset=utf-8' },
    error: null
  })
  const text = JSON.stringify(value)
  for (const secret of ['secret', 'Bearer', 'sid', 'token', '123']) assert.equal(text.includes(secret), false, secret)
})

test('failed requests, non-JSON and empty bodies are described without their content', () => {
  const failed = sanitizeNetworkRequest({ method: 'POST', uri: 'https://api.example.com/v1/login', startTime: 10, endTime: 2, request: { error: { message: 'Connection refused\nsensitive' } } })
  assert.equal(failed?.error, 'request failed')
  assert.equal(failed?.durationMs, null)
  assert.deepEqual(responseKind('<html>secret</html>', 'text/html'), { kind: 'non-json', contentType: 'text/html', bytes: 19 })
  assert.deepEqual(responseKind(null, 'application/json'), { kind: 'empty' })
  assert.deepEqual(responseKind('{"a":{"b":[1,2]}}', undefined), { kind: 'json', shape: { a: { b: ['number'] } }, contentType: null })
  assert.deepEqual(jsonShape({ k: Array(50).fill(0) }), { k: ['number'] })
})

test('paths and hosts are bounded and instance ids anonymized', () => {
  assert.equal(anonymizePath('/users/12/files/1f2e3d4c-5b6a-7987-8654-a3b2c1d0e9f8?a=1'), '/users/:id/files/:id')
  assert.equal(anonymizePath('/' + 'x'.repeat(100)), '/:id')
  assert.equal(sanitizeNetworkRequest({ uri: 'not a url' })?.host, '')
})
