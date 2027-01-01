import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFigmaFrameUrl } from './frame.ts'

test('parses only an HTTPS Figma design frame', () => {
  assert.deepEqual(parseFigmaFrameUrl('https://www.figma.com/design/abc123/App?node-id=12-34'), { url: 'https://www.figma.com/design/abc123/App?node-id=12-34', fileKey: 'abc123', nodeId: '12-34' })
  assert.throws(() => parseFigmaFrameUrl('http://www.figma.com/design/a/App?node-id=1-2'))
  assert.throws(() => parseFigmaFrameUrl('https://evil.example/design/a/App?node-id=1-2'))
  assert.throws(() => parseFigmaFrameUrl('https://www.figma.com/design/a/App?node-id=1-2&token=x'))
})
