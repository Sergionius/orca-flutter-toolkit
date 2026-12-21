import assert from 'node:assert/strict'
import test from 'node:test'
import { configurationFromForm, emptyForm, formFromEntry } from './presentation/panel/configuration/form.ts'

test('the form shows an entry as editable lines and rebuilds it without the empty fields', () => {
  const form = formFromEntry({
    name: 'Dev', type: 'dart', request: 'attach', program: 'lib/main_dev.dart', cwd: 'app', deviceId: 'iphone', flutterMode: 'profile',
    preLaunchTask: 'gen', toolArgs: ['--flavor', 'dev', 3], args: ['--dart-define=A=b c'], env: { STAGE: 'dev', N: 1 }
  })
  assert.deepEqual(form, {
    name: 'Dev', program: 'lib/main_dev.dart', cwd: 'app', deviceId: 'iphone', flutterMode: 'profile', request: 'attach', preLaunchTask: 'gen',
    toolArgs: '--flavor\ndev\n3', args: '--dart-define=A=b c', env: 'STAGE=dev\nN=1'
  })
  const rebuilt = configurationFromForm(form)
  assert.deepEqual(rebuilt, {
    name: 'Dev', request: 'attach', program: 'lib/main_dev.dart', cwd: 'app', deviceId: 'iphone', flutterMode: 'profile', preLaunchTask: 'gen',
    toolArgs: ['--flavor', 'dev', '3'], args: ['--dart-define=A=b c'], env: { STAGE: 'dev', N: '1' }
  })
  assert.deepEqual(configurationFromForm(emptyForm('  New  ')), { name: 'New', request: 'launch' })
  assert.deepEqual(formFromEntry(null), emptyForm())
  assert.equal(formFromEntry({ name: 'x', request: 'weird' }).request, 'launch')
})

test('lines are split and trimmed, an argument keeps its spaces, and a broken environment line is reported', () => {
  const entry = configurationFromForm({ ...emptyForm('A'), args: '  --dart-define=A=b c \n\n--no-dds\n', env: 'A=1\nB=x=y\n' })
  assert.deepEqual(entry, { name: 'A', request: 'launch', args: ['--dart-define=A=b c', '--no-dds'], env: { A: '1', B: 'x=y' } })
  assert.deepEqual(configurationFromForm({ ...emptyForm('A'), env: 'EMPTY=\n' }), { name: 'A', request: 'launch', env: { EMPTY: '' } })
  assert.throws(() => configurationFromForm({ ...emptyForm('A'), env: 'BROKEN\n' }), /KEY=value: "BROKEN"/)
  assert.throws(() => configurationFromForm({ ...emptyForm('A'), env: '=1\n' }), /KEY=value: "=1"/)
})
