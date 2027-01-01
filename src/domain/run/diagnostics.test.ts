import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDiagnosticsMarkdown, parseDiagnostics } from './diagnostics.ts'

const banner = '══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞═════════════════════════════════════════════════════════'

test('groups repeated Flutter errors by the problem line, not by the shared banner', () => {
  const result = parseDiagnostics([
    { id: 2, message: `${banner}\nThe following assertion was thrown building LoginScreen:\n'package:app/login.dart:12:7'\nInvalid value` },
    { id: 3, message: `${banner}\nThe following assertion was thrown building LoginScreen:\n'package:app/login.dart:12:7'` },
    { id: 4, message: `${banner}\nThe following _TypeError was thrown building HomeScreen:\ntype 'Null' is not a subtype` }
  ], 1)
  assert.equal(result.length, 2)
  assert.deepEqual(result.map((item) => item.count), [2, 1])
  assert.equal(result[0].kind, 'flutter.error')
  assert.equal(result[0].message, 'The following assertion was thrown building LoginScreen:')
  assert.equal(result[0].stack[0], "'package:app/login.dart:12:7'")
  assert.equal(result[0].context[0], 'Invalid value')
})

test('overflow reports, pixel counts and links never split or leak', () => {
  const result = parseDiagnostics([
    { id: 5, message: 'A RenderFlex overflowed by 42 pixels on the bottom.\nhttps://127.0.0.1:50123/abc=/ flutter: debugPaint\nThe relevant error-causing widget was: Column' },
    { id: 6, message: 'A RenderFlex overflowed by 99 pixels on the bottom.' }
  ])
  assert.equal(result.length, 1)
  assert.equal(result[0].kind, 'overflow')
  assert.equal(result[0].count, 2)
  assert.equal(result[0].context.some((line) => line.includes('127.0.0.1')), false)
  assert.equal(result[0].context.includes('The relevant error-causing widget was: Column'), false)
})

test('ordinary output and records before the boundary are ignored', () => {
  assert.deepEqual(parseDiagnostics([{ id: 1, message: 'flutter: build done' }, { id: 2, message: 'Exception: bad', level: 'info' }], 2), [])
  assert.equal(parseDiagnostics([{ id: 3, message: 'flutter: build done' }]).length, 0)
})

test('markdown names the cause and keeps stacks short', () => {
  const items = parseDiagnostics([{ id: 9, message: 'Exception: cannot fetch\n#0 main (file:///app/main.dart:10:5)\n#1 run' }])
  const markdown = formatDiagnosticsMarkdown(items, { operation: 'reload' })
  assert.match(markdown, /## Flutter errors after the last hot reload/)
  assert.match(markdown, /### 1\. exception · Exception: cannot fetch/)
  assert.match(markdown, /#0 main/)
  assert.equal(formatDiagnosticsMarkdown([]), '')
})
