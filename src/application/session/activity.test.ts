import assert from 'node:assert/strict'
import test from 'node:test'
import { createActivityCoordinator } from './activity.ts'

test('reserves run and build independently per workspace', () => {
  const activities = createActivityCoordinator()
  const run = activities.reserve('A', 'run')
  assert.deepEqual(activities.current('A'), { kind: 'run', phase: 'starting' })
  assert.throws(() => activities.reserve('A', 'run'), /already active/)
  assert.throws(() => activities.reserve('A', 'build'), /Stop the current run/)
  const other = activities.reserve('B', 'build')
  assert.deepEqual(activities.current('B'), { kind: 'build', phase: 'building' })
  run.release()
  assert.equal(activities.current('A'), null)
  other.setPhase('cancelling')
  assert.deepEqual(activities.current('B'), { kind: 'build', phase: 'cancelling' })
  other.release()
  assert.equal(activities.current('B'), null)
})

test('a released reservation cannot clear its replacement', () => {
  const activities = createActivityCoordinator()
  const first = activities.reserve('A', 'run')
  first.release()
  const second = activities.reserve('A', 'run')
  first.release()
  assert.deepEqual(activities.current('A'), { kind: 'run', phase: 'starting' })
  second.release()
})
