import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertCommandInput, assertCommandOutput } from './command-validation.ts'

test('accepts valid inputs across panel command groups', () => {
  assert.doesNotThrow(() => assertCommandInput('flutter.build', {
    workspaceId: 'workspace', packageName: 'app', target: 'lib/main.dart', mode: 'debug', configuration: null
  }))
  assert.doesNotThrow(() => assertCommandInput('flutter.writeLaunchConfiguration', {
    configuration: { name: 'Debug' }, workspaceId: 'workspace', expected: '{}', originalName: 'Debug', dryRun: true
  }))
  assert.doesNotThrow(() => assertCommandInput('flutter.startTests', {
    workspaceId: 'workspace', packageName: 'app', scope: {}, coverage: true, device: null
  }))
  assert.doesNotThrow(() => assertCommandInput('flutter.selectDevice', { id: 'device', workspaceId: 'workspace' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.openDevToolsPage', { page: 'inspector' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.widgetPicker.start', { workspaceId: 'workspace', packageName: '.', runId: 'run' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.widgetPicker.cancel', { workspaceId: 'workspace', packageName: null, runId: 'run' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.widgetPicker.state', { workspaceId: 'workspace', packageName: '.', runId: 'run' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.runLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run', limit: 10, afterId: 2, filter: { level: 'error' } }))
  assert.doesNotThrow(() => assertCommandInput('flutter.runLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run', afterId: 0 }))
  assert.doesNotThrow(() => assertCommandInput('flutter.clearRunLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.copyRunLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run', fromId: 1, toId: 2 }))
  assert.doesNotThrow(() => assertCommandInput('agent.setup.prepare', { workspaceId: 'workspace', packageName: '.', cli: true, agents: true, claude: false, location: 'workspace' }))
  assert.doesNotThrow(() => assertCommandInput('agent.setup.apply', { workspaceId: 'workspace', packageName: '.', previewId: 'preview' }))
  assert.doesNotThrow(() => assertCommandInput('flutter.widgetFeedback.agents', { workspaceId: 'workspace' }))
})

test('rejects malformed inputs with the command-specific error', () => {
  assert.throws(() => assertCommandInput('flutter.build', { workspaceId: 'workspace', mode: 'debug', configuration: null }), /Invalid input for flutter\.build/)
  assert.throws(() => assertCommandInput('flutter.writeLaunchConfiguration', { configuration: 'not-an-object' }), /Invalid input for flutter\.writeLaunchConfiguration/)
  assert.throws(() => assertCommandInput('flutter.startTests', { scope: 'not-an-object' }), /Invalid input for flutter\.startTests/)
  assert.throws(() => assertCommandInput('flutter.selectDevice', { id: 42 }), /Invalid input for flutter\.selectDevice/)
  assert.throws(() => assertCommandInput('flutter.openDevToolsPage', { page: 42 }), /Invalid input for flutter\.openDevToolsPage/)
  assert.throws(() => assertCommandInput('flutter.widgetPicker.start', { workspaceId: 'workspace', packageName: '.', runId: '' }), /Invalid input for flutter\.widgetPicker\.start/)
  assert.throws(() => assertCommandInput('flutter.widgetPicker.state', { workspaceId: 'workspace', runId: 'run' }), /Invalid input for flutter\.widgetPicker\.state/)
  assert.throws(() => assertCommandInput('flutter.runLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run', limit: 101 }), /Invalid input for flutter\.runLogs/)
  assert.throws(() => assertCommandInput('flutter.copyRunLogs', { workspaceId: 'workspace', packageName: '.', runId: 'run', fromId: 3, toId: 2 }), /Invalid input for flutter\.copyRunLogs/)
  assert.throws(() => assertCommandInput('agent.setup.prepare', { cli: true, agents: true, claude: false, location: '/tmp' }), /Invalid input for agent\.setup\.prepare/)
  assert.throws(() => assertCommandInput('agent.setup.apply', { previewId: 42, workspaceId: 'workspace' }), /Invalid input for agent\.setup\.apply/)
  assert.throws(() => assertCommandInput('flutter.widgetFeedback.agents', { workspaceId: '' }), /Invalid input for flutter\.widgetFeedback\.agents/)
})

test('preserves object and string output validation rules', () => {
  assert.doesNotThrow(() => assertCommandOutput('flutter.build', { workspaceId: 'workspace' }))
  assert.doesNotThrow(() => assertCommandOutput('flutter.openBuildDirectory', 'file:///tmp/build'))
  assert.doesNotThrow(() => assertCommandOutput('flutter.widgetPicker.state', { status: 'selected', context: { workspaceId: 'workspace', packageName: '.', runId: 'run' }, generation: 1, widget: { name: 'Button', source: { file: 'lib/main.dart', line: 12, column: 3 }, parents: [{ name: 'Scaffold', source: null }] }, error: null }))
  assert.throws(() => assertCommandOutput('flutter.build', 'unexpected'), /Invalid output for flutter\.build/)
  assert.throws(() => assertCommandOutput('flutter.devices', null), /Invalid output for flutter\.devices/)
  assert.throws(() => assertCommandOutput('flutter.widgetPicker.state', { status: 'selected', context: null, generation: 1, widget: { name: 'Button', source: { file: '/private/secret.dart', line: 1, column: 1 }, parents: [] }, error: null }), /Invalid output for flutter\.widgetPicker\.state/)
})
