import assert from 'node:assert/strict'
import test from 'node:test'
import { formatWidgetFeedbackMarkdown, validateComment } from './widget-feedback.ts'

test('formats safe feedback markdown with optional source and multiline unicode text', () => {
  const markdown = formatWidgetFeedbackMarkdown([{ id: '1', intent: 'change', widgetName: 'Text*', source: { file: 'lib/main.dart', line: 4, column: null }, widgetPath: ['Home', 'Text'], comment: 'Сделай *шире*\nи не меняй `key`.' }])
  assert.match(markdown, /Text\\\*/)
  assert.match(markdown, /lib\/main\.dart:4/)
  assert.match(markdown, /Сделай \*шире\*/)
  assert.doesNotMatch(markdown, /\/Users\//)
})
test('omits unavailable source and rejects empty or control-only comments', () => {
  const markdown = formatWidgetFeedbackMarkdown([{ id: '1', intent: 'question', widgetName: 'Text', source: null, widgetPath: [], comment: 'Why?' }])
  assert.doesNotMatch(markdown, /File:/)
  assert.equal(validateComment(' \u0000\n '), null)
})
test('exports the widget path from the root element down to the selected widget', () => {
  const markdown = formatWidgetFeedbackMarkdown([{ id: '1', intent: 'change', widgetName: 'ElevatedButton', source: null, widgetPath: ['LoginScreen', 'Column', 'ElevatedButton'], comment: 'Follow the path' }])
  assert.match(markdown, /Widget path: LoginScreen > Column > ElevatedButton/)
})
