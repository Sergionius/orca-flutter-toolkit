import test from 'node:test'
import assert from 'node:assert/strict'
import { compareImages } from './compare.ts'

test('compares images without stretching or hiding size differences', () => {
  const a = { bytes: new Uint8Array([255, 0, 0, 255]), width: 1, height: 1, format: 'rgba' as const }
  const b = { bytes: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]), width: 2, height: 1, format: 'rgba' as const }
  assert.deepEqual(compareImages(a, b), { width: 2, height: 1, differingPixels: 2, totalPixels: 2, differenceRatio: 1 })
})
