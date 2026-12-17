import assert from 'node:assert/strict'
import { hostError, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const snapshot = { workspaceId: 'app', projects: ['.'], packageName: '.', state: 'idle', session: null, device: null, configuration: null }
const context = { workspaceId: 'app', branch: 'main', displayName: 'App', terminals: [] }

function hostWith(requests: Record<string, unknown>, settings?: Record<string, unknown>) {
  const calls: { name: string; input: unknown }[] = []
  const defaults: Record<string, unknown> = {
    'flutter.context': snapshot,
    'flutter.cancelBuild': {},
    'flutter.devices': { ...snapshot, devices: [{ id: 'ios', name: 'iPhone' }] },
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [] },
    'flutter.emulators': { emulators: [] },
    'flutter.project': { extensions: [], platforms: [] }
  }
  // A function reply is recorded and answers with what it returns; any other reply is returned as is.
  const replies = Object.fromEntries(Object.entries({ ...defaults, ...requests }).map(([name, reply]) => [name, typeof reply !== 'function' ? reply : (input: unknown) => {
    calls.push({ name, input })
    return reply(input)
  }]))
  return { host: mockHost({ settings, requests: replies }), calls }
}

test('panel keeps the run controls above tabs and only draws the selected tab', async () => {
  let current = snapshot
  let scans = 0
  const { host } = hostWith({
    'flutter.context': () => current,
    'flutter.devices': () => { scans++; return { ...snapshot, devices: [{ id: 'ios', name: 'iPhone' }] } }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
    assert.deepEqual(ui.refusals, [])
    assert.ok(ui.find({ type: 'Button', text: 'Run' }))
    assert.equal(ui.find({ type: 'Button', text: 'Reload' })?.props.disabled, true)
    assert.equal(ui.find({ type: 'Button', text: 'Start build' }), null, 'the Build tab is not drawn yet')
    assert.ok(ui.find({ type: 'Select', label: 'Device' })?.props.options?.some((o: { value: string }) => o.value === 'ios'))
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true } })
    assert.equal(ui.find({ type: 'Button', text: 'Reload' })?.props.disabled, false)
    assert.equal(ui.find({ type: 'Button', text: 'Run' })?.props.disabled, true)
    current = { ...snapshot, workspaceId: 'other', projects: [], packageName: null }
    await ui.emit('workspace.changed', { context: { ...context, workspaceId: 'other' } })
    assert.equal(ui.find({ type: 'Button', text: 'Run' }), null)
    assert.ok(ui.find({ text: /No Flutter project/ }))
    assert.equal(scans, 1)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('build tab sends the chosen artifact and cancels; other tabs stay reachable while it runs', async () => {
  const { host, calls } = hostWith({
    'flutter.build': (input: { target: string }) => ({ state: 'building', target: input.target, mode: 'release', logs: [] }),
    'flutter.cancelBuild': () => ({ state: 'cancelling' }),
    'flutter.releaseChecks': (input: { target: string }) => ({ workspaceId: 'app', target: input.target, checks: [{ platform: 'android', level: 'error', messages: ['The release build type is signed with the debug keystore.'] }] })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.select({ type: 'Tabs' }, 'build')
    assert.equal(calls.some((call) => call.name === 'flutter.releaseChecks'), false, 'a debug APK has no signing checks')
    await ui.select({ label: 'Artifact' }, 'aab:release')
    assert.deepEqual(calls.find((call) => call.name === 'flutter.releaseChecks')?.input, { target: 'aab', workspaceId: 'app' })
    assert.ok(ui.find({ type: 'Callout', label: 'Android release signing' }))
    assert.ok(ui.find({ text: 'The release build type is signed with the debug keystore.' }))
    assert.ok(ui.find({ text: /do not prove that the artifact can be published/ }))
    await ui.press({ type: 'Button', text: 'Start build' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.build'), { name: 'flutter.build', input: { workspaceId: 'app', packageName: '.', configuration: null, target: 'aab', mode: 'release' } })
    await ui.post('flutter.state', { ...snapshot, build: { state: 'building', target: 'aab', mode: 'release', logs: ['Running Gradle'], directory: null } })
    assert.equal(ui.find({ type: 'Button', text: 'Run' })?.props.disabled, true)
    assert.ok(ui.find({ text: 'Running Gradle' }))
    assert.ok(ui.find({ type: 'Badge', text: 'Building' }))
    await ui.press({ type: 'Button', text: 'Cancel' })
    await ui.post('flutter.state', { ...snapshot, build: { state: 'cancelling', target: 'aab', mode: 'release', logs: ['Running Gradle'], directory: null } })
    assert.ok(ui.find({ type: 'Badge', text: 'Cancelling' }))
    assert.deepEqual(calls.find((call) => call.name === 'flutter.cancelBuild'), { name: 'flutter.cancelBuild', input: { workspaceId: 'app' } }, JSON.stringify({ calls, summary: ui.summary(), tree: ui.tree() }))
    await ui.select({ type: 'Tabs' }, 'devtools')
    assert.equal(ui.find({ text: 'Running Gradle' }), null)
    assert.ok(ui.find({ type: 'ListItem', label: 'Flutter Inspector' })?.props.disabled)
    await ui.select({ type: 'Tabs' }, 'tools')
    assert.equal(ui.find({ type: 'ListItem', label: 'Flutter Doctor' }), null, 'the SDK group starts collapsed')
    await ui.toggle({ type: 'Collapsible', label: 'SDK' })
    assert.ok(ui.find({ type: 'ListItem', label: 'Flutter Doctor' }))
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('problems tab filters the analyzer output by level', async () => {
  const problems = [
    { severity: 'error', file: '/app/lib/a.dart', line: 3, message: 'Missing semicolon', display: 'lib/a.dart' },
    { severity: 'warning', file: '/app/lib/b.dart', line: 7, message: 'Unused import', display: 'lib/b.dart' },
    { severity: 'info', file: '/app/lib/c.dart', line: 1, message: 'Prefer const', display: 'lib/c.dart' }
  ]
  const { host } = hostWith({ 'flutter.analyze': { problems } })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Problems' })
    assert.ok(ui.find({ text: /Run Analyze to list problems/ }))
    await ui.press({ type: 'ListItem', text: 'Analyze' })
    await ui.settled()
    assert.ok(ui.find({ type: 'ListItem', label: 'Missing semicolon' }))
    assert.ok(ui.find({ type: 'ListItem', label: 'Prefer const' }))
    await ui.select({ label: 'Show' }, 'warning')
    assert.ok(ui.find({ type: 'ListItem', label: 'Unused import' }))
    assert.equal(ui.find({ type: 'ListItem', label: 'Missing semicolon' }), null)
    await ui.select({ label: 'Show' }, 'error')
    assert.equal(ui.find({ type: 'ListItem', label: 'Unused import' }), null)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('settings tab shows and changes the plugin settings', async () => {
  const { host } = hostWith({}, { formatOnSave: true, sdkMode: 'fvm' })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Settings' })
    assert.equal(ui.find({ type: 'Switch', label: 'Format Dart on save' })?.props.checked, true)
    assert.equal(ui.find({ type: 'Switch', label: 'Hot reload on save' })?.props.checked, true)
    assert.equal(ui.find({ type: 'Select', label: 'SDK command' })?.props.value, 'fvm')
    await ui.toggle({ type: 'Switch', label: 'Format Dart on save' })
    await ui.select({ type: 'Select', label: 'SDK command' }, 'flutter')
    await ui.settled()
    assert.equal(host.data().settings.formatOnSave, false)
    assert.equal(host.data().settings.sdkMode, 'flutter')
    assert.equal(ui.find({ type: 'Switch', label: 'Format Dart on save' })?.props.checked, false)
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.refusals, [])
  } finally { ui.unmount() }
})

test('the panel language follows Orca unless the setting forces one', async () => {
  const { host } = hostWith({})
  const ru = await mount(panel, { host, locale: 'ru-RU' })
  try {
    await ru.emit('workspace.changed', { context })
    assert.ok(ru.find({ type: 'Button', text: 'Запустить' }))
    assert.ok(ru.find({ type: 'Tabs', label: 'Разделы Flutter' }))
    assert.ok(ru.find({ type: 'Select', label: 'Устройство' }))
    assert.deepEqual(ru.errors, [])
  } finally { ru.unmount() }
  const english = hostWith({}, { panelLanguage: 'en' })
  const forced = await mount(panel, { host: english.host, locale: 'ru-RU' })
  try {
    await forced.emit('workspace.changed', { context })
    assert.ok(forced.find({ type: 'Button', text: 'Run' }))
  } finally { forced.unmount() }
})

test('a running build shows in the header, and stale analyzer results never reach another workspace', async () => {
  let current: unknown = snapshot
  // The analyzer answers after the workspace has changed underneath it.
  const { host } = hostWith({
    'flutter.context': () => current,
    'flutter.analyze': () => new Promise((resolve) => setTimeout(() => resolve({ problems: [{ severity: 'error', file: '/app/lib/a.dart', line: 3, message: 'From the old workspace', display: 'lib/a.dart' }] }), 40))
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, build: { state: 'building', target: 'apk', mode: 'debug', logs: [], directory: null } })
    assert.ok(ui.find({ type: 'Badge', text: 'Building' }))
    assert.ok(ui.find({ text: 'Building APK · debug' }))
    assert.equal(ui.find({ type: 'Button', text: 'Run' })?.props.disabled, true)
    await ui.press({ type: 'IconButton', label: 'Problems' })
    const pressing = ui.press({ type: 'ListItem', label: 'Analyze' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    current = { ...snapshot, workspaceId: 'other', projects: ['other'], packageName: 'other' }
    await ui.emit('workspace.changed', { context: { ...context, workspaceId: 'other' } })
    await pressing
    await ui.settled()
    await ui.press({ type: 'IconButton', label: 'Problems' })
    assert.ok(ui.find({ text: /Run Analyze to list problems/ }))
    assert.equal(ui.find({ type: 'ListItem', label: 'From the old workspace' }), null)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('rerun needs a previous run; attach stays reachable while a device must be chosen', async () => {
  const twoDevices = { ...snapshot, devices: [{ id: 'ios', name: 'iPhone' }, { id: 'android', name: 'Pixel' }] }
  const { host } = hostWith({ 'flutter.devices': () => twoDevices })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.equal(ui.find({ type: 'Button', text: 'Run' })?.props.disabled, true)
    assert.ok(ui.find({ text: 'Select a device to run.' }))
    assert.equal(ui.find({ type: 'Button', text: 'Rerun' })?.props.disabled, true)
    assert.equal(ui.find({ type: 'Button', text: 'Attach' })?.props.disabled, false)
    await ui.post('flutter.state', { ...snapshot, canRerun: true })
    assert.equal(ui.find({ type: 'Button', text: 'Rerun' })?.props.disabled, false)
    await ui.post('flutter.state', { ...snapshot, canRerun: true, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true } })
    assert.equal(ui.find({ type: 'Button', text: 'Rerun' })?.props.disabled, true)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a refused setting change restores the shown value and reports the error', async () => {
  const { host } = hostWith({}, { formatOnSave: false })
  host.respond('settings.set', () => { throw hostError('not_permitted', 'Settings are locked') })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Settings' })
    await ui.toggle({ type: 'Switch', label: 'Format Dart on save' })
    await ui.settled()
    assert.ok(ui.find({ type: 'Text', text: 'Settings are locked' }))
    assert.equal(ui.find({ type: 'Switch', label: 'Format Dart on save' })?.props.checked, false)
    assert.equal(host.data().settings.formatOnSave, false)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('changing the panel language redraws the panel and persists the setting', async () => {
  const { host } = hostWith({})
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Settings' })
    await ui.select({ type: 'Select', label: 'Panel language' }, 'ru')
    await ui.settled()
    assert.equal(host.data().settings.panelLanguage, 'ru')
    assert.ok(ui.find({ type: 'Select', label: 'Язык панели' }))
    assert.ok(ui.find({ type: 'IconButton', label: 'Назад к вкладкам' }))
    await ui.press({ type: 'IconButton', label: 'Назад к вкладкам' })
    assert.ok(ui.find({ type: 'Tabs', label: 'Разделы Flutter' }))
    assert.ok(ui.find({ type: 'Button', text: 'Запустить' }))
    await ui.press({ type: 'IconButton', label: 'Проблемы' })
    assert.ok(ui.find({ type: 'Tabs', label: 'Разделы Flutter' }) === null)
    assert.ok(ui.find({ type: 'ListItem', label: 'Анализ' }))
    assert.ok(ui.find({ text: 'Запустите «Анализ», чтобы увидеть проблемы.' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('the configuration editor previews the resulting launch.json and writes only after that', async () => {
  const entry = { name: 'Development', program: 'lib/main.dart', preCommand: null, deviceId: null, flutterMode: 'debug', request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{\n  // envs\n  "configurations": [{ "type": "dart", "name": "Development", "flutterMode": "debug", "program": "lib/main.dart" }]\n}'
  const written = '{\n  "configurations": [{ "type": "dart", "name": "Staging", "flutterMode": "debug", "program": "lib/main.dart", "toolArgs": ["--flavor", "staging"] }]\n}'
  const { host, calls } = hostWith({
    // The worker's snapshot agrees with the listing about the selected configuration.
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': (input: { dryRun?: boolean }) => (input.dryRun
      ? { text: written, jsonc: true, created: false, count: 1 }
      : { message: 'Saved Staging to launch.json', workspaceId: 'app', configurations: [{ ...entry, name: 'Staging', toolArgs: ['--flavor', 'staging'] }], selected: 'Staging', text: written })
  })
  const writes = () => calls.filter((call) => call.name === 'flutter.writeLaunchConfiguration')
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.equal(ui.find({ type: 'Input', label: 'Name' }), null)
    await ui.press({ type: 'IconButton', label: 'Edit configurations' })
    assert.equal(ui.find({ type: 'Input', label: 'Name' })?.props.value, 'Development')
    await ui.type({ type: 'Input', label: 'Name' }, 'Staging', { replace: true })
    await ui.type({ type: 'Textarea', label: 'Flutter arguments' }, '--flavor\nstaging', { replace: true })
    assert.equal(ui.find({ type: 'Button', text: 'Write file' })?.props.disabled, true)
    await ui.press({ type: 'Button', text: 'Show changes' })
    assert.deepEqual(writes()[0], {
      name: 'flutter.writeLaunchConfiguration',
      input: {
        workspaceId: 'app', expected: text, originalName: 'Development', dryRun: true, acceptReformat: false,
        configuration: { name: 'Staging', request: 'launch', program: 'lib/main.dart', flutterMode: 'debug', toolArgs: ['--flavor', 'staging'] }
      }
    })
    assert.ok(ui.find({ text: 'Comments and trailing commas in launch.json will be removed.' }))
    assert.ok(ui.find({ text: '1 configurations will remain in the file.' }))
    assert.equal(ui.find({ type: 'Button', text: 'Write file' })?.props.disabled, false)
    await ui.press({ type: 'Button', text: 'Write file' })
    assert.equal(writes()[1].input.dryRun, false)
    assert.equal(writes()[1].input.acceptReformat, true)
    assert.equal(ui.find({ type: 'Input', label: 'Name' }), null)
    assert.equal(ui.find({ type: 'Select', label: 'Configuration' })?.props.value, 'Staging')
    assert.ok(ui.find({ text: 'Saved Staging to launch.json' }))
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('a new configuration starts empty, a removal needs its preview, and Cancel closes the editor', async () => {
  const entry = { name: 'Development', program: null, preCommand: null, deviceId: null, flutterMode: null, request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{ "configurations": [{ "type": "dart", "name": "Development" }] }'
  const { host, calls } = hostWith({
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': (input: { remove?: boolean }) => (input.remove
      ? { message: 'Removed Development from launch.json', workspaceId: 'app', configurations: [], selected: null, text: '{ "configurations": [] }' }
      : { text: '{}', jsonc: false, created: false, count: 1 })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'New configuration' })
    assert.equal(ui.find({ type: 'Input', label: 'Name' })?.props.invalid, true)
    assert.equal(ui.find({ type: 'Button', text: 'Remove' }), null)
    await ui.press({ type: 'IconButton', label: 'Cancel' })
    assert.equal(ui.find({ type: 'Input', label: 'Name' }), null)
    await ui.press({ type: 'IconButton', label: 'Edit configurations' })
    await ui.press({ type: 'Button', text: 'Remove' })
    assert.ok(ui.find({ text: 'Remove "Development" from launch.json. Show the changes, then write.' }))
    assert.equal(ui.find({ type: 'Input', label: 'Name' }), null)
    assert.equal(ui.find({ type: 'Button', text: 'Write file' })?.props.disabled, true)
    await ui.press({ type: 'Button', text: 'Show changes' })
    await ui.press({ type: 'Button', text: 'Write file' })
    assert.deepEqual(calls.filter((call) => call.name === 'flutter.writeLaunchConfiguration').map((call) => ({ remove: call.input.remove, originalName: call.input.originalName, dryRun: call.input.dryRun })), [
      { remove: true, originalName: 'Development', dryRun: true },
      { remove: true, originalName: 'Development', dryRun: false }
    ])
    assert.equal(ui.find({ type: 'Select', label: 'Configuration' })?.props.disabled, true)
    assert.equal(ui.find({ type: 'IconButton', label: 'Edit configurations' })?.props.disabled, true)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a folder workspace whose change event carries no id still shows what the worker focuses', async () => {
  let current: unknown = { ...snapshot, workspaceId: 'folder::/tmp/app' }
  const { host, calls } = hostWith({
    'flutter.context': () => current,
    'flutter.devices': () => ({ ...snapshot, workspaceId: 'folder::/tmp/app', devices: [{ id: 'ios', name: 'iPhone' }] }),
    'flutter.releaseChecks': (input: { target: string }) => ({ workspaceId: 'folder::/tmp/app', target: input.target, checks: [] })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context: { branch: 'main', displayName: 'app', terminals: [] } })
    assert.ok(ui.find({ type: 'Button', text: 'Run' }), 'the project of the workspace the worker focuses')
    await ui.select({ type: 'Tabs' }, 'build')
    await ui.select({ label: 'Artifact' }, 'aab:release')
    assert.equal(calls.find((call) => call.name === 'flutter.releaseChecks')?.input.workspaceId, 'folder::/tmp/app')
    await ui.post('flutter.state', { ...snapshot, workspaceId: 'folder::/tmp/app', state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true } })
    assert.equal(ui.find({ type: 'Button', text: 'Reload' })?.props.disabled, false, 'worker snapshots are applied under the adopted id')
    current = { ...snapshot, workspaceId: null, projects: [], packageName: null }
    await ui.emit('workspace.changed', { context: null })
    assert.ok(ui.find({ text: /No Flutter project/ }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})
