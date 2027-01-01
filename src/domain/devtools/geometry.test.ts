import test from 'node:test'
import assert from 'node:assert/strict'
import { verifiedRect } from './geometry.ts'
test('geometry is only emitted when finite and valid', () => { assert.deepEqual(verifiedRect({ left: 1, top: 2, width: 3, height: 4 }), { left: 1, top: 2, width: 3, height: 4 }); assert.equal(verifiedRect({ left: 0, top: 0, width: -1, height: 1 }), null); assert.equal(verifiedRect({ left: 0, top: 0, width: 1 }), null) })
