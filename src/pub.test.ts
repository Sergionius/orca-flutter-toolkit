import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseOutdated, pubLinks, pubPlan } from './domain/quality/pub.ts'

test('pub outdated becomes a sorted list of direct and dev dependencies with the update they allow', () => {
  const recorded = JSON.parse(readFileSync(new URL('./pub.fixture.json', import.meta.url), 'utf8'))
  const [pkg] = parseOutdated(JSON.stringify(recorded))
  assert.equal(pkg.name, 'package_info_plus')
  assert.equal(pkg.current, '4.0.0')
  assert.equal(pkg.latest, '10.2.2')
  assert.equal(pkg.update, 'major', 'an exact pin still lets --major-versions reach the latest')
  assert.equal(pkg.dev, false)
  const mixed = parseOutdated(JSON.stringify({ packages: [
    { package: 'b', kind: 'direct', current: { version: '1.0.0' }, upgradable: { version: '2.0.0' }, latest: { version: '2.0.0' } },
    { package: 'a', kind: 'direct', current: { version: '1.0.0' }, upgradable: { version: '1.5.0' }, latest: { version: '3.0.0' } },
    { package: 'c', kind: 'direct dev', current: { version: '1.0.0' }, upgradable: { version: '1.5.0' }, latest: { version: '3.0.0' } },
    { package: 'd', kind: 'transitive', current: { version: '1.0.0' }, upgradable: null, latest: { version: '2.0.0' } },
    { package: 'e', kind: 'direct', current: null, upgradable: { version: '2.0.0' }, latest: { version: '2.0.0' } },
    { package: 'f', kind: 'direct', current: { version: '2.0.0' }, upgradable: { version: '2.0.0' }, latest: { version: '2.0.0' } },
    { package: 'g', kind: 'direct', current: { version: '1.0.0' }, upgradable: { version: '1.0.0' }, latest: null },
    { package: 'k', kind: 'direct', current: { version: '1.0.0' }, upgradable: { version: '1.0.0' }, resolvable: { version: '1.0.0' }, latest: { version: '2.0.0' } },
    { package: 'h', kind: 'direct', current: { version: '1.0.0' }, upgradable: { version: '1.1.0' }, latest: { version: '1.1.0' }, isDiscontinued: true, replacedBy: 'h2', isCurrentRetracted: true, isCurrentAffectedByAdvisory: true }
  ] }))
  assert.deepEqual(mixed.map((p) => [p.name, p.update]), [
    ['b', 'compatible'], ['h', 'compatible'], ['a', 'major'], ['c', 'major'], ['e', 'unlockable'], ['k', 'blocked'], ['f', 'none'], ['g', 'none']
  ])
  assert.equal(mixed[3].dev, true)
  assert.equal(mixed[3].kind, 'direct dev')
  assert.deepEqual([mixed[1].discontinued, mixed[1].replacedBy, mixed[1].retracted, mixed[1].advisory], [true, 'h2', true, true])
  assert.deepEqual(parseOutdated('{"packages": []}'), [])
  assert.throws(() => parseOutdated('Resolving...'), /did not return JSON/)
})

test('pub commands take validated package names only', () => {
  assert.deepEqual(pubPlan('add', { name: 'dio' }), { tool: 'flutter', title: 'Flutter: Add Package', args: 'pub add dio', enter: true })
  assert.equal(pubPlan('add', { name: 'lints', dev: true }).args, 'pub add --dev lints')
  assert.equal(pubPlan('remove', { names: ['a', 'b_c'] }).args, 'pub remove a b_c')
  assert.equal(pubPlan('upgrade', { names: ['a'] }).args, 'pub upgrade a')
  assert.equal(pubPlan('major', { names: ['a', 'b'] }).args, 'pub upgrade --major-versions a b')
  assert.throws(() => pubPlan('add', {}), /Name one or more packages/)
  assert.throws(() => pubPlan('add', { name: 'Dio' }), /Invalid package name/)
  assert.throws(() => pubPlan('add', { name: 'a;rm -rf' }), /Invalid package name/)
  assert.throws(() => pubPlan('add', { name: 'a'.repeat(65) }), /Invalid package name/)
  assert.throws(() => pubPlan('publish', { name: 'a' }), /Unknown pub action/)
  assert.deepEqual(pubLinks('dio'), { page: 'https://pub.dev/packages/dio', changelog: 'https://pub.dev/packages/dio/changelog' })
})
