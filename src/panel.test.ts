import assert from 'node:assert/strict'
import { hostError, mockHost, mount, test } from 'orca/testing'
import { read, set } from 'orca'
import * as panel from './panel'
import { formFromEntry } from './domain/configuration/form.ts'
import { openConfigurationEditor } from './presentation/panel/configuration/state.ts'
import { loadingDevices, loadingEmulators, requests } from './presentation/panel/state/workspace.ts'
import { createDeviceActions } from './presentation/panel/actions/devices.ts'

const snapshot = { workspaceId: 'app', projects: ['.'], packageName: '.', state: 'idle', session: null, device: null, configuration: null }
const context = { workspaceId: 'app', branch: 'main', displayName: 'App', terminals: [] }

function hostWith(requests: Record<string, unknown>, settings?: Record<string, unknown>, results?: Record<string, unknown>) {
  const calls: { name: string; input: unknown }[] = []
  const defaults: Record<string, unknown> = {
    'flutter.context': snapshot,
    'flutter.cancelBuild': {},
    'flutter.cancelTests': () => ({}),
    'flutter.tests': { workspaceId: 'app', files: ['test/widget_test.dart'], run: null },
    'flutter.buildOptions': { workspaceId: 'app', targets: [{ target: 'apk', modes: ['debug', 'release'] }, { target: 'aab', modes: ['release'] }], history: [] },
    'flutter.openBuildDirectory': (input: unknown) => ({ message: 'Opened build directory.' }),
    'flutter.pubOutdated': { workspaceId: 'app', packages: [] },
    'flutter.localizations': { workspaceId: 'app', packageName: '.', template: 'lib/l10n/app_en.arb', notice: null, locales: [{ locale: 'app_ru.arb', file: 'lib/l10n/app_ru.arb', total: 3, missing: ['hello'] }] },
    'flutter.pub': () => ({ message: 'flutter pub upgrade dio' }),
    'flutter.startTests': () => ({ state: 'running', files: [], summary: { total: 0, passed: 0, failed: 0, skipped: 0, running: 0, time: null }, coverage: null, logs: [], failed: [], scope: { name: null, files: null, failed: 0, coverage: false, device: null } }),
    'flutter.devices': { ...snapshot, devices: [{ id: 'ios', name: 'iPhone' }] },
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [] },
    'flutter.emulators': { emulators: [] },
    'flutter.androidImages': { workspaceId: 'app', images: [{ id: 'system-images;android-35;google_apis;arm64-v8a', label: 'android-35 · google_apis · arm64-v8a' }] },
    'flutter.prepareAvd': (input: unknown) => ({ message: 'Review the AVD command in the terminal.' }),
    'flutter.project': { extensions: [], platforms: [] },
    'flutter.widgetFeedback.agents': { workspaceId: 'app', generation: 1, status: 'ready', agents: [] , error: null },
    'agent.integration': { workspaceId: 'app', packageName: '.', mode: 'smart', status: 'idle', reason: null, reasonCode: null, refreshAvailable: false, refreshExpected: false, currentOperation: null, lastOperation: null, lastMessage: null, agentEvents: 'available', agentBridge: 'enabled' },
    'agent.setup': { workspaceId: 'app', packageName: '.', cli: { state: 'absent', version: null, expectedVersion: '1.11.0', pathReady: false, commandPath: '/tmp/flutter-toolkit', reason: null }, agents: { file: 'AGENTS.md', path: null, state: 'missing', revision: null, preview: null }, claude: { file: 'CLAUDE.md', path: null, state: 'missing', revision: null, preview: null }, location: 'workspace', partial: true },
    'agent.setup.check': { workspaceId: 'app', packageName: '.', cli: { state: 'absent', version: null, expectedVersion: '1.11.0', pathReady: false, commandPath: '/tmp/flutter-toolkit', reason: null }, agents: { file: 'AGENTS.md', path: null, state: 'missing', revision: null, preview: null }, claude: { file: 'CLAUDE.md', path: null, state: 'missing', revision: null, preview: null }, location: 'workspace', partial: true }
  }
  // A function reply is recorded and answers with what it returns; any other reply is returned as is.
  const replies = Object.fromEntries(Object.entries({ ...defaults, ...requests }).map(([name, reply]) => [name, typeof reply !== 'function' ? reply : (input: unknown) => {
    calls.push({ name, input })
    return reply(input)
  }]))
  return { host: mockHost({ settings, requests: replies, results }), calls }
}

test('panel remount keeps extracted reactive state and setup subscriptions without duplicating the root view', async () => {
  const { host } = hostWith({})
  const first = await mount(panel, { host })
  first.unmount()
  const second = await mount(panel, { host })
  try {
    await second.emit('workspace.changed', { context })
    assert.ok(second.find({ type: 'Button', text: 'Run' }))
    assert.deepEqual(second.errors, [])
  } finally { second.unmount() }
})

test('Logs loads all 2000 messages and Run previews 200 with a shared clear action', async () => {
  const history = { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  let messages: string[] = []
  const { host, calls } = hostWith({
    'flutter.openLogEditor': () => ({ message: null }),
    'flutter.runLogs': (input: { afterId: number; limit: number }) => {
      assert.deepEqual(input, JSON.parse(JSON.stringify(input)))
      const { afterId, limit } = input
      const records = messages.slice(afterId, afterId + limit).map((message, i) => ({ id: afterId + i + 1, timestamp: 1000, level: 'info', message }))
      return { ...history, records, count: messages.length, firstId: messages.length ? 1 : null, lastId: messages.length || null,
        matchingCount: messages.length, pageFirstId: records[0]?.id ?? null, pageLastId: records.at(-1)?.id ?? null, hasPrevious: !!afterId, hasNext: afterId + limit < messages.length }
    },
    'flutter.clearRunLogs': () => ({ ...snapshot, logs: [], logHistory: { ...history, clearRevision: 1 } })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, logHistory: history })
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'logs')
    assert.deepEqual(calls.find(c => c.name === 'flutter.runLogs')?.input, { workspaceId: 'app', packageName: '.', runId: 'run-id', limit: 100, afterId: 0 })
    messages = Array.from({ length: 2000 }, (_, i) => `message-${i}`)
    const updated = { ...snapshot, logs: messages.slice(-200), logHistory: { ...history, firstId: 1, lastId: messages.length, count: messages.length } }
    await ui.post('flutter.state', updated)
    await ui.settled()
    assert.deepEqual(ui.errors, [])
    assert.ok(ui.find({ text: /message-0$/ }))
    assert.ok(ui.find({ text: /message-1999$/ }))
    assert.equal(ui.find({ type: 'Button', text: 'Earlier' }), null)
    assert.equal(ui.find({ type: 'Button', text: 'Latest' }), null)
    assert.equal(ui.find({ type: 'Badge', text: 'Error' }), null)
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'run')
    assert.equal(ui.find({ type: 'CodeView' })?.props.code, messages.slice(-200).join('\n'))
    assert.equal(ui.find({ type: 'CodeView' })?.props.label, undefined)
    await ui.press({ type: 'IconButton', label: 'Open logs in editor' })
    await ui.press({ type: 'Button', text: 'Open Logs' })
    await ui.press({ type: 'IconButton', label: 'Open logs in editor' })
    assert.deepEqual(calls.filter(c => c.name === 'flutter.openLogEditor').map(c => c.input), Array(2).fill({ workspaceId: 'app', packageName: '.', runId: 'run-id' }))
    assert.ok(ui.find({ text: /message-1999$/ }))
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'run')
    await ui.press({ type: 'IconButton', label: 'Clear application logs' })
    assert.equal(ui.find({ type: 'CodeView' }), null)
    assert.equal(calls.filter(c => c.name === 'flutter.clearRunLogs').length, 1)
    assert.deepEqual(calls.find(c => c.name === 'flutter.clearRunLogs')?.input, { workspaceId: 'app', packageName: '.', runId: 'run-id' })
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('run output draws its buttons above the log', async () => {
  const { host } = hostWith({})
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, logs: ['line-1', 'line-2'] })
    await ui.settled()
    const openLogs = ui.find({ type: 'Button', text: 'Open Logs' })
    const log = ui.find({ type: 'CodeView' })
    assert.ok(openLogs, 'run output shows the Open Logs button')
    assert.ok(log, 'run output shows the log')
    const rank = (path: string) => path.split(/[^0-9]+/).filter(Boolean).map(Number)
    const a = rank(openLogs.path); const b = rank(log.path)
    let order = a.length - b.length
    for (let i = 0; i < Math.min(a.length, b.length) && order === 0; i++) order = a[i] - b[i]
    assert.ok(order < 0, `buttons (${openLogs.path}) must be drawn above the log (${log.path})`)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('Logs clears in one click and continues receiving new messages', async () => {
  const history = { historyId: 'live', count: 1, firstId: 1, lastId: 1, evicted: 0, clearRevision: 0, records: [] }
  let id = 1
  const { host, calls } = hostWith({
    'flutter.runLogs': () => ({ ...history, firstId: id, lastId: id, clearRevision: id - 1,
      records: [{ id, timestamp: 1000, level: 'info', message: `entry-${id}` }],
      matchingCount: 1, pageFirstId: id, pageLastId: id, hasPrevious: false, hasNext: false }),
    'flutter.clearRunLogs': () => ({ ...snapshot, logs: [], logHistory: { ...history, count: 0, firstId: null, lastId: null, clearRevision: 1 } })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, logHistory: history })
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'logs')
    assert.ok(ui.find({ text: /entry-1$/ }))
    await ui.press({ type: 'IconButton', label: 'Clear application logs' })
    assert.equal(calls.filter(c => c.name === 'flutter.clearRunLogs').length, 1)
    assert.equal(ui.find({ text: /entry-1$/ }), null)
    id = 2
    await ui.post('flutter.state', { ...snapshot, logHistory: { ...history, firstId: id, lastId: id, clearRevision: 1 } })
    assert.ok(ui.find({ text: /entry-2$/ }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('large Logs stays within Orca limits and exposes full messages on selection', async () => {
  const history = { historyId: 'large', count: 2000, firstId: 1, lastId: 2000, evicted: 0, clearRevision: 0, records: [] }
  const message = 'x'.repeat(990)
  const { host } = hostWith({
    'flutter.runLogs': ({ afterId }: { afterId: number }) => {
      const records = Array.from({ length: 100 }, (_, i) => ({ id: afterId + i + 1, timestamp: 1000, level: 'info', message: `${message}-${afterId + i + 1}` }))
      return { ...history, records, matchingCount: 2000, pageFirstId: afterId + 1, pageLastId: afterId + 100, hasPrevious: !!afterId, hasNext: afterId + 100 < 2000 }
    }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, logHistory: history, logs: Array(200).fill('a'.repeat(400)) })
    await ui.settled()
    assert.ok(ui.find({ type: 'CodeView' }), JSON.stringify([ui.errors, ui.warnings, ui.summary().slice(0, 25)]))
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'logs')
    await ui.settled()
    assert.deepEqual(ui.errors, [])
    assert.equal(ui.rowsOf({ type: 'Table' }).length, 2000)
    await ui.selectRows({ type: 'Table' }, ['2000'])
    assert.equal(ui.find({ type: 'CodeView' })?.props.code, `${message}-2000`)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('Tools exposes Pub Get and Clean only when expanded, without opening Project', async () => {
  const { host, calls } = hostWith({ 'flutter.do': () => ({ message: null }) })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.equal(ui.find({ type: 'Button', text: 'Pub Get' }), null)
    assert.equal(ui.find({ type: 'Button', text: 'Clean' }), null)
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    await ui.press({ type: 'Button', text: 'Pub Get' })
    await ui.press({ type: 'Button', text: 'Clean' })
    assert.deepEqual(calls.filter(({ name }) => name === 'flutter.do').map(({ input }) => input), [
      { id: 'pubGet', workspaceId: 'app' }, { id: 'clean', workspaceId: 'app' }
    ])
    await ui.post('flutter.state', { ...snapshot, build: { state: 'building', target: 'apk', mode: 'debug', logs: [], directory: null } })
    assert.equal(ui.find({ type: 'Button', text: 'Clean' })?.props.disabled, true)
    await ui.toggle({ type: 'Collapsible', label: 'Project' })
    assert.equal(ui.find({ type: 'ListItem', label: 'Clean' }), null)
    assert.equal(ui.find({ type: 'ListItem', label: 'Pub Get' }), null)
    assert.ok(ui.find({ type: 'ListItem', label: 'Clean (all)' }))
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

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

test('root package has a readable label and unsupported macOS is not offered as a runnable device', async () => {
  const selected = { id: 'macos', name: 'macOS' }
  const state = { ...snapshot, projects: ['.', 'packages/shared'], projectNames: { '.': 'panavto_app', 'packages/shared': 'shared_widgets' }, device: selected }
  const { host } = hostWith({
    'flutter.context': state,
    'flutter.devices': { ...state, devices: [
      { id: 'macos', name: 'macOS', platformType: 'macos' },
      { id: 'ios', name: 'iPhone', platformType: 'ios' }
    ] },
    'flutter.project': { extensions: [], platforms: ['macos'] },
    'flutter.selectDevice': { message: 'Device: iPhone' }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.settled()
    assert.deepEqual(ui.find({ type: 'Select', label: 'Package' })?.props.options?.map((o: { label: string }) => o.label), ['panavto_app', 'shared_widgets'])
    const options = ui.find({ type: 'Select', label: 'Device' })?.props.options ?? []
    assert.ok(!options.some((o: { value: string }) => o.value === 'macos'))
    assert.ok(options.some((o: { value: string }) => o.value === 'ios'))
    assert.equal(ui.find({ type: 'Select', label: 'Device' })?.props.value, '')
    assert.equal(ui.find({ type: 'Button', text: 'Run' })?.props.disabled, true)
    await ui.select({ type: 'Select', label: 'Device' }, 'ios')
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
    await ui.settled()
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
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'run')
    await ui.toggle({ type: 'Collapsible', label: 'DevTools' })
    assert.equal(ui.find({ text: 'Running Gradle' }), null)
    assert.ok(ui.find({ type: 'ListItem', label: 'Flutter Inspector' })?.props.disabled)
    await ui.toggle({ type: 'Collapsible', label: 'DevTools' })
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    assert.equal(ui.find({ type: 'ListItem', label: 'Flutter Doctor' }), null, 'the SDK group starts collapsed')
    await ui.toggle({ type: 'Collapsible', label: 'SDK' })
    assert.ok(ui.find({ type: 'ListItem', label: 'Flutter Doctor' }))
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('the run and build tabs warn that configured pre-launch tasks have a 10-minute limit', async () => {
  const chosen = { ...snapshot, configuration: 'Dev' }
  const { host } = hostWith({
    'flutter.context': chosen,
    'flutter.devices': { ...chosen, devices: [{ id: 'ios', name: 'iPhone' }] },
    'flutter.launchConfigurations': { workspaceId: 'app', selected: 'Dev', configurations: [{ name: 'Dev', args: [], preCommand: 'flutter pub get' }] }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.settled()
    assert.ok(ui.find({ text: 'Pre-launch tasks stop after 10 minutes.' }))
    await ui.select({ type: 'Tabs' }, 'build')
    assert.ok(ui.find({ text: 'Pre-launch tasks stop after 10 minutes.' }))
  } finally { ui.unmount() }
})

test('a remembered build is selected without running it and needs an explicit start', async () => {
  const { host, calls } = hostWith({
    'flutter.buildOptions': { workspaceId: 'app', targets: [{ target: 'apk', modes: ['debug', 'release'] }, { target: 'web', modes: ['release'] }],
      history: [{ target: 'web', mode: 'release', state: 'success', at: 1766000000000, packageName: '.', configuration: null, directory: '/tmp/app/build/web' }] },
    'flutter.build': (input: unknown) => ({ state: 'building', target: 'web', mode: 'release', logs: [], directory: null })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.select({ type: 'Tabs' }, 'build')
    await ui.settled()
    await ui.toggle({ type: 'Collapsible', label: 'Recent builds' })
    await ui.press({ type: 'ListItem', label: 'web · Release' })
    assert.equal(calls.some((call) => call.name === 'flutter.build'), false)
    assert.equal(ui.find({ type: 'Select', label: 'Artifact' })?.props.value, 'web:release')
    await ui.press({ type: 'Button', text: /Open build folder/ })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.openBuildDirectory')?.input, { workspaceId: 'app', packageName: '.', target: 'web', mode: 'release' })
    await ui.press({ type: 'Button', text: 'Start build' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.build')?.input, { workspaceId: 'app', packageName: '.', configuration: null, target: 'web', mode: 'release' })
  } finally { ui.unmount() }
})

test('AVD creation lists only installed images and prepares, never runs, the chosen command', async () => {
  const { host, calls } = hostWith({})
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'Emulators and platforms' })
    await ui.toggle({ type: 'Collapsible', label: 'Android system images' })
    assert.equal(calls.some((call) => call.name === 'flutter.prepareAvd'), false)
    await ui.press({ type: 'Button', text: 'List installed images' })
    await ui.type({ type: 'Input', label: 'New emulator name' }, 'Demo_35', { replace: true })
    await ui.press({ type: 'Button', text: 'Prepare AVD creation' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.prepareAvd')?.input,
      { workspaceId: 'app', name: 'Demo_35', image: 'system-images;android-35;google_apis;arm64-v8a' })
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('GPS requires a chosen emulator and an explicit preset confirmation', async () => {
  const chosen = { ...snapshot, device: { id: 'emulator-5554', name: 'Android Emulator' } }
  const { host, calls } = hostWith({
    'flutter.context': chosen,
    'flutter.devices': { ...chosen, devices: [{ id: 'emulator-5554', name: 'Android Emulator', platformType: 'android' }] },
    'flutter.setGps': (input: unknown) => ({ message: 'GPS location set on the selected emulator.' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'Emulators and platforms' })
    await ui.toggle({ type: 'Collapsible', label: 'Emulator GPS' })
    assert.equal(ui.find({ type: 'Button', text: 'Set GPS on selected emulator' })?.props.disabled, true)
    await ui.press({ type: 'Button', text: 'Cupertino' })
    assert.equal(calls.some((call) => call.name === 'flutter.setGps'), false)
    await ui.press({ type: 'Button', text: 'Set GPS on selected emulator' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.setGps')?.input, { workspaceId: 'app', id: 'emulator-5554', preset: 'cupertino' })
  } finally { ui.unmount() }
})

test('native error snapshots are opt-in, filterable and cleared without exporting', async () => {
  const chosen = { ...snapshot, device: { id: 'emulator-5554', name: 'Android Emulator' } }
  const { host, calls } = hostWith({
    'flutter.context': chosen,
    'flutter.devices': { ...chosen, devices: [{ id: 'emulator-5554', name: 'Android Emulator', platformType: 'android' }] },
    'flutter.deviceLogs': (input: unknown) => ({ workspaceId: 'app', id: 'emulator-5554', source: 'Android device errors', lines: ['Error alpha', 'Error beta'] })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    await ui.toggle({ type: 'Collapsible', label: 'Native logs' })
    assert.equal(calls.some((call) => call.name === 'flutter.deviceLogs'), false)
    await ui.press({ type: 'Button', text: 'Read native errors' })
    assert.ok(ui.find({ text: /Error alpha/ }))
    await ui.press({ type: 'Button', text: 'Clear logs' })
    assert.equal(ui.find({ text: /Error alpha/ }), null)
  } finally { ui.unmount() }
})

test('ARB audit runs on demand and shows missing keys in Tools', async () => {
  const { host } = hostWith({})
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    await ui.toggle({ type: 'Collapsible', label: 'Localizations' })
    await ui.press({ type: 'Button', text: 'Audit ARB files' })
    await ui.settled()
    assert.ok(ui.find({ text: /app_ru.arb/ }))
    assert.match(JSON.stringify(ui.tree()), /Missing keys.*hello/)
    assert.deepEqual(ui.errors, [])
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
    assert.equal(ui.find({ type: 'Input', label: 'Flutter SDK path' })?.props.value, '')
    await ui.type({ type: 'Input', label: 'Flutter SDK path' }, '/opt/flutter', { replace: true })
    assert.equal(host.data().settings.flutterSdkPath, undefined, 'typing does not save partial SDK paths')
    await ui.press({ type: 'Button', text: 'Save SDK path' })
    await ui.toggle({ type: 'Switch', label: 'Format Dart on save' })
    await ui.select({ type: 'Select', label: 'SDK command' }, 'flutter')
    await ui.settled()
    assert.equal(host.data().settings.formatOnSave, false)
    assert.equal(host.data().settings.sdkMode, 'flutter')
    assert.equal(host.data().settings.flutterSdkPath, '/opt/flutter')
    assert.equal(ui.find({ type: 'Switch', label: 'Format Dart on save' })?.props.checked, false)
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.refusals, [])
  } finally { ui.unmount() }
})

test('Tools opens Figma Compare and all six verification switches default to on independently', async () => {
  let attempts = 0
  const { host, calls } = hostWith({'flutter.compare.open': () => ({message:null, tokenState:attempts++ ? 'saved' : 'missing', running:false})}, {}, {'secrets.protection': {status:'os-keyring'}})
  const ui = await mount(panel, {host})
  try {
    await ui.emit('workspace.changed', {context})
    await ui.toggle({type:'Collapsible',label:'Tools'})
    await ui.press({type:'Button',text:'Figma Compare'})
    assert.deepEqual(calls.find(c=>c.name==='flutter.compare.open')?.input,{workspaceId:'app'})
    const field = {type:'Input',label:'Figma token'}
    assert.equal(ui.find(field)?.props.type, 'password')
    await ui.type(field, 'test-fixture', {replace:true})
    await ui.press({type:'Button',text:'Save and open comparison'})
    assert.equal(host.data().secrets.figmaToken,'test-fixture')
    assert.equal(ui.find(field),null)
    assert.equal(attempts,2)
    assert.ok(ui.find({text:/Token saved.*main editor/}))
    assert.ok(!JSON.stringify(calls).includes('test-fixture'))
    await ui.toggle({type:'Collapsible',label:'Agent Integration'})
    for (const label of ['Verify the app after agent refresh','Allow agent screenshots','Detect new app errors','Automatically return new errors','Network Inspector for agents','Visual Widget Picker feedback']) {
      assert.equal(ui.find({type:'Switch',label})?.props.checked,true,label)
    }
    await ui.toggle({type:'Switch',label:'Allow agent screenshots'})
    assert.equal(host.data().settings.agentScreenshots,false)
    assert.equal(ui.find({type:'Switch',label:'Detect new app errors'})?.props.checked,true)
    assert.deepEqual(ui.errors,[])
  } finally {ui.unmount()}
})

test('Agent Integration previews selected components and applies only after confirmation', async () => {
  const { host, calls } = hostWith({
    'agent.setup.prepare': (input: { cli: boolean; agents: boolean; claude: boolean; location: string }) => ({ id: 'preview-1', workspaceId: 'app', packageName: '.', request: input, cli: input.cli ? { state: 'absent', version: null, expectedVersion: '1.11.0', commandPath: '/tmp/flutter-toolkit', pathReady: false } : null, instruction: input.agents ? { target: input.location, paths: ['/app/AGENTS.md'], files: [{ file: 'AGENTS.md', path: '/app/AGENTS.md', state: 'missing', revision: 'r', preview: 'managed' }] } : null }),
    'agent.setup.apply': () => ({ workspaceId: 'app', packageName: '.', cli: { message: 'installed', installed: true, state: 'installed' }, instructions: { applied: ['/app/AGENTS.md'], rejected: [], refreshRequired: [] } })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    await ui.toggle({ type: 'Collapsible', label: 'Agent Integration' })
    await ui.post('flutter.state', { ...snapshot, device: { id: 'android-01', name: 'Android' } })
    await ui.press({ type: 'Button', text: 'Set up agent integration' })
    assert.equal((calls.find(call => call.name === 'agent.setup.prepare')?.input as { packageName: string }).packageName, '.')
    assert.equal(calls.some((call) => call.name === 'agent.setup.apply'), false)
    assert.ok(ui.find({ text: 'Preview changes' }))
    await ui.press({ type: 'Button', text: 'Apply selected changes' })
    assert.equal(calls.filter((call) => call.name === 'agent.setup.apply').length, 1)
    assert.ok(ui.find({ text: /installed/ }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('Agent Integration shows absent, partial, complete and conflicting states', async () => {
  const states = [
    ['Not installed', 'missing', 'missing'],
    ['Installed', 'current', 'missing'],
    ['Installed', 'current', 'current'],
    ['conflict', 'modified', 'corrupt']
  ] as const
  for (const [cli, agents, claude] of states) {
    const { host } = hostWith({
      'agent.setup': { workspaceId: 'app', packageName: '.', cli: { state: cli === 'Not installed' ? 'absent' : cli === 'conflict' ? 'conflict' : 'installed', version: null, expectedVersion: '1.11.0', pathReady: cli === 'Installed', commandPath: '/tmp/flutter-toolkit', reason: null }, agents: { file: 'AGENTS.md', path: '/app/AGENTS.md', state: agents, revision: 'r', preview: null }, claude: { file: 'CLAUDE.md', path: '/app/CLAUDE.md', state: claude, revision: 'r', preview: null }, location: 'workspace', partial: cli !== 'Installed' || agents !== 'current' || claude !== 'current' }
    })
    const ui = await mount(panel, { host })
    try {
      await ui.emit('workspace.changed', { context })
      await ui.toggle({ type: 'Collapsible', label: 'Tools' })
      await ui.toggle({ type: 'Collapsible', label: 'Agent Integration' })
      const tree = JSON.stringify(ui.tree())
      assert.ok(tree.includes(cli))
      assert.ok(tree.includes(agents))
      assert.ok(tree.includes(claude))
      assert.deepEqual(ui.errors, [])
    } finally { ui.unmount() }
  }
})

test('auto selects Simplified Chinese for a zh-CN Orca locale', async () => {
  const { host } = hostWith({})
  const ui = await mount(panel, { host, locale: 'zh-CN' })
  try {
    await ui.emit('workspace.changed', { context })
    assert.ok(ui.find({ type: 'Button', text: '运行' }))
    assert.ok(ui.find({ type: 'Tabs', label: 'Flutter 区域' }))
    assert.ok(ui.find({ type: 'Select', label: '设备' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a forced Simplified Chinese setting overrides an English Orca locale', async () => {
  const { host } = hostWith({}, { panelLanguage: 'zh-CN' })
  const ui = await mount(panel, { host, locale: 'en-US' })
  try {
    await ui.emit('workspace.changed', { context })
    assert.ok(ui.find({ type: 'Button', text: '运行' }))
    assert.ok(ui.find({ type: 'Tabs', label: 'Flutter 区域' }))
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

test('loading devices redraws the header and the device select as busy, not idle', async () => {
  const { host } = hostWith({})
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.equal(ui.find({ type: 'Badge', text: 'Idle' }), null)
    assert.ok(ui.find({ type: 'IconButton', label: 'Refresh' }))
    set(loadingDevices, true)
    await ui.rerender()
    assert.ok(ui.find({ type: 'Badge', text: 'Loading' }))
    assert.equal(ui.find({ type: 'Spinner' }), null)
    assert.ok(ui.find({ type: 'IconButton', label: 'Refresh' }))
    assert.ok(ui.find({ text: 'Updating devices…' }))
    assert.equal(ui.find({ text: 'Select a device to run.' }), null)
    const select = ui.find({ type: 'Select', label: 'Device' })
    assert.equal(select?.props.placeholder, 'Loading devices…')
    set(loadingDevices, false)
    set(loadingEmulators, true)
    await ui.rerender()
    assert.ok(ui.find({ type: 'Badge', text: 'Loading' }))
    set(loadingEmulators, false)
    await ui.rerender()
    assert.equal(ui.find({ type: 'Badge', text: 'Idle' }), null)
    assert.ok(ui.find({ type: 'IconButton', label: 'Refresh' }))
    assert.equal(ui.find({ type: 'Spinner' }), null)
    assert.equal(ui.find({ type: 'Select', label: 'Device' })?.props.placeholder, 'Select device')
    assert.ok(ui.find({ text: 'Select a device to run.' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a device or emulator listing in flight raises the loading flag until it settles', async () => {
  set(loadingDevices, false); set(loadingEmulators, false)
  let releases: (() => void)[] = []
  const rpc = { request: (name: string) => new Promise((resolve) => releases.push(() => resolve(name === 'flutter.devices' ? { ...snapshot, devices: [] } : { emulators: [] }))) } as unknown as Parameters<typeof createDeviceActions>[0]
  const actions = createDeviceActions(rpc, { generation: () => 0, onSnapshot: () => {}, refreshProject: () => {}, fail: () => {}, guarded: async (work) => { await work() } })
  try {
    const devices = actions.refreshDevices()
    assert.equal(read(loadingDevices), true)
    releases.forEach((release) => release()); releases = []
    await devices
    assert.equal(read(loadingDevices), false)
    const emulators = actions.refreshEmulators()
    assert.equal(read(loadingEmulators), true)
    releases.forEach((release) => release()); releases = []
    await emulators
    assert.equal(read(loadingEmulators), false)
  } finally { set(loadingDevices, false); set(loadingEmulators, false) }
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

test('switching from English to Simplified Chinese redraws settings, navigation and actions', async () => {
  const { host } = hostWith({}, { panelLanguage: 'en' })
  const ui = await mount(panel, { host, locale: 'en-US' })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Settings' })
    await ui.select({ type: 'Select', label: 'Panel language' }, 'zh-CN')
    await ui.settled()
    assert.ok(ui.find({ type: 'Select', label: '面板语言' }))
    assert.ok(ui.find({ type: 'IconButton', label: '返回标签页' }))
    await ui.press({ type: 'IconButton', label: '返回标签页' })
    assert.ok(ui.find({ type: 'Tabs', label: 'Flutter 区域' }))
    assert.ok(ui.find({ type: 'Button', text: '运行' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('Simplified Chinese selection persists when the panel is reopened', async () => {
  const { host } = hostWith({})
  const first = await mount(panel, { host, locale: 'en-US' })
  await first.emit('workspace.changed', { context })
  await first.press({ type: 'IconButton', label: 'Settings' })
  await first.select({ type: 'Select', label: 'Panel language' }, 'zh-CN')
  await first.settled()
  assert.equal(host.data().settings.panelLanguage, 'zh-CN')
  first.unmount()
  const second = await mount(panel, { host, locale: 'en-US' })
  try {
    await second.emit('workspace.changed', { context })
    assert.ok(second.find({ type: 'Button', text: '运行' }))
    assert.deepEqual(second.errors, [])
  } finally { second.unmount() }
})

test('Simplified Chinese can switch back to Russian, English and auto', async () => {
  const { host } = hostWith({}, { panelLanguage: 'zh-CN' })
  const ui = await mount(panel, { host, locale: 'ru-RU' })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: '设置' })
    await ui.select({ type: 'Select', label: '面板语言' }, 'ru')
    await ui.settled()
    assert.ok(ui.find({ type: 'Select', label: 'Язык панели' }))
    assert.ok(ui.find({ type: 'Button', text: 'Запустить' }))
    await ui.select({ type: 'Select', label: 'Язык панели' }, 'en')
    await ui.settled()
    assert.ok(ui.find({ type: 'Select', label: 'Panel language' }))
    assert.ok(ui.find({ type: 'Button', text: 'Run' }))
    await ui.select({ type: 'Select', label: 'Panel language' }, 'auto')
    await ui.settled()
    assert.ok(ui.find({ type: 'Select', label: 'Язык панели' }))
    assert.ok(ui.find({ type: 'Button', text: 'Запустить' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a refused Chinese language change restores the previous language', async () => {
  const { host } = hostWith({}, { panelLanguage: 'en' })
  host.respond('settings.set', () => { throw hostError('not_permitted', 'Settings are locked') })
  const ui = await mount(panel, { host, locale: 'en-US' })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Settings' })
    await ui.select({ type: 'Select', label: 'Panel language' }, 'zh-CN')
    await ui.settled()
    assert.ok(ui.find({ type: 'Select', label: 'Panel language' }))
    assert.ok(ui.find({ type: 'Text', text: 'Settings are locked' }))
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

test('configuration responses cannot change a newly identified form or generation', async () => {
  const entry = { name: 'Development', program: 'lib/main.dart', preCommand: null, deviceId: null, flutterMode: 'debug', request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{ "configurations": [{ "type": "dart", "name": "Development" }] }'
  const { host } = hostWith({
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': (input: { dryRun?: boolean }) => {
      if (!input.dryRun) {
        requests.next()
        openConfigurationEditor('Development', entry, formFromEntry, text, requests.get())
      }
      return input.dryRun
        ? { text, jsonc: false, created: false, count: 1 }
        : { message: 'old form', workspaceId: 'app', configurations: [], selected: null, text }
    }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Edit configurations' })
    await ui.type({ type: 'Input', label: 'Name' }, 'Changed', { replace: true })
    await ui.press({ type: 'Button', text: 'Show changes' })
    await ui.press({ type: 'Button', text: 'Write file' })
    assert.equal(ui.find({ type: 'Input', label: 'Name' })?.props.value, 'Development')
    assert.equal(ui.find({ text: 'old form' }), null)
    assert.equal(ui.find({ type: 'Select', label: 'Configuration' })?.props.value, 'Development')
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('a failed configuration write is observable in the Orca panel runner', async () => {
  const entry = { name: 'Development', program: 'lib/main.dart', preCommand: null, deviceId: null, flutterMode: 'debug', request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{ "configurations": [{ "type": "dart", "name": "Development" }] }'
  const { host } = hostWith({
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': (input: { dryRun?: boolean }) => input.dryRun
      ? { text, jsonc: false, created: false, count: 1 }
      : (() => { throw hostError('write_failed', 'launch.json is locked') })()
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Edit configurations' })
    await ui.type({ type: 'Input', label: 'Name' }, 'Staging', { replace: true })
    await ui.press({ type: 'Button', text: 'Show changes' })
    await ui.press({ type: 'Button', text: 'Write file' })
    assert.equal(ui.find({ type: 'Input', label: 'Name' })?.props.value, 'Staging')
    assert.ok(ui.find({ text: 'launch.json is locked' }))
  } finally { ui.unmount() }
})

test('a failed configuration preview keeps the form open, clears the preview and reports the error', async () => {
  const entry = { name: 'Development', program: 'lib/main.dart', preCommand: null, deviceId: null, flutterMode: 'debug', request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{ "configurations": [{ "type": "dart", "name": "Development" }] }'
  const { host, calls } = hostWith({
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': () => { throw hostError('preview_failed', 'launch.json changed on disk') }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Edit configurations' })
    await ui.type({ type: 'Input', label: 'Name' }, 'Staging', { replace: true })
    await ui.press({ type: 'Button', text: 'Show changes' })
    assert.ok(ui.find({ type: 'Input', label: 'Name' }))
    assert.equal(ui.find({ type: 'Button', text: 'Write file' })?.props.disabled, true)
    assert.ok(ui.find({ text: 'launch.json changed on disk' }))
    assert.equal(calls.filter((call) => call.name === 'flutter.writeLaunchConfiguration').length, 1)
  } finally { ui.unmount() }
})

test('a new configuration starts empty, a removal needs its preview, and Cancel closes the editor', async () => {
  const entry = { name: 'Development', program: null, preCommand: null, deviceId: null, flutterMode: null, request: 'launch', cwd: null, preLaunchTask: null, toolArgs: [], args: [], env: {} }
  const text = '{ "configurations": [{ "type": "dart", "name": "Development" }] }'
  const { host, calls } = hostWith({
    'flutter.devices': () => ({ ...snapshot, configuration: 'Development', devices: [] }),
    'flutter.launchConfigurations': { workspaceId: 'app', configurations: [entry], selected: 'Development', text },
    'flutter.writeLaunchConfiguration': (input: { remove?: boolean; dryRun?: boolean }) => (input.dryRun
      ? { text: '{ "configurations": [] }', jsonc: false, created: false, count: 0 }
      : { message: 'Removed Development from launch.json', workspaceId: 'app', configurations: [], selected: null, text: '{ "configurations": [] }' })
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
    await ui.settled()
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
    'flutter.releaseChecks': (input: { target: string }) => ({ workspaceId: 'folder::/tmp/app', target: input.target, checks: [] }),
    'flutter.buildOptions': { workspaceId: 'folder::/tmp/app', targets: [{ target: 'apk', modes: ['debug', 'release'] }, { target: 'aab', modes: ['release'] }], history: [] }
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context: { branch: 'main', displayName: 'app', terminals: [] } })
    assert.ok(ui.find({ type: 'Button', text: 'Run' }), 'the project of the workspace the worker focuses')
    await ui.select({ type: 'Tabs' }, 'build')
    await ui.settled()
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

test('the widget tree loads from the running app and opens a node source', async () => {
  const tree = { workspaceId: 'app', truncated: false, nodes: 3, root: { name: 'RootWidget', children: [
    { name: 'MainApp', file: 'lib/main.dart', line: 4, inside: true, children: [{ name: 'Text', file: '/pub/cache/some_package.dart', line: 9, inside: false }] }
  ] } }
  const { host, calls } = hostWith({
    'flutter.widgetTree': () => tree,
    'flutter.openFile': () => ({ message: 'Opened lib/main.dart' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.toggle({ type: 'Collapsible', label: 'DevTools' })
    await ui.toggle({ type: 'Collapsible', label: 'Widget tree' })
    assert.equal(ui.find({ type: 'Button', text: 'Load widget tree' })?.props.disabled, true, 'nothing is running yet')
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true } })
    assert.equal(ui.find({ type: 'Button', text: 'Load widget tree' })?.props.disabled, false)
    await ui.press({ type: 'Button', text: 'Load widget tree' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.widgetTree')?.input, { workspaceId: 'app' })
    const treeView = ui.find({ type: 'Tree', label: 'Widget tree' })
    assert.ok(treeView, 'the tree renders after loading')
    assert.ok(JSON.stringify(treeView?.props.items).includes('"label":"MainApp","description":"main.dart:4"'))
    assert.ok(ui.find({ text: '3 nodes' }))
    // Opening the source goes through the worker, which refuses paths outside the workspace.
    await ui.selectItem({ type: 'Tree', label: 'Widget tree' }, 'w0')
    await ui.press({ type: 'Button', text: 'Open source' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.openFile')?.input, { path: 'lib/main.dart' })
    // A node outside the workspace keeps its location but offers no open.
    await ui.selectItem({ type: 'Tree', label: 'Widget tree' }, 'w0.0')
    assert.ok(ui.find({ text: 'Source outside this workspace.' }))
    assert.equal(ui.find({ type: 'Button', text: 'Open source' }), null)
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

const idlePicker = { status: 'idle', context: null, generation: 0, widget: null, error: null }
const pickForAgent = { type: 'Button', text: 'Select widget for AI agent' } as const
const agentMessage = { type: 'Textarea', label: 'Message to agent' } as const
const messageOptions = { type: 'Collapsible', label: 'Message options' } as const
const widgetDetails = { type: 'Collapsible', label: 'Widget details and parents' } as const

test('widget picker is hidden at rest, switches to Run, selects a parent, opens source and cancels', async () => {
  const runHistory = { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  const waiting = { status: 'waiting', context: { workspaceId: 'app', packageName: '.', runId: 'run-id' }, generation: 1, widget: null, error: null }
  const selected = { status: 'selected', context: waiting.context, generation: 1, widget: {
    name: 'ElevatedButton', source: { file: 'lib/screens/login.dart', line: 142, column: 12 },
    parents: [{ name: 'Padding', source: { file: 'lib/screens/login.dart', line: 140, column: 3 } }, { name: 'LoginScreen', source: null }]
  }, error: null }
  const { host, calls } = hostWith({
    'flutter.widgetPicker.start': () => waiting,
    'flutter.widgetPicker.state': () => idlePicker,
    'flutter.widgetPicker.cancel': () => ({ ...waiting, status: 'idle', widget: null }),
    'flutter.openFile': () => ({ message: 'Opened lib/screens/login.dart' }),
    'flutter.widgetFeedback.copy': () => ({ message: 'Feedback copied.' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    assert.equal(ui.find(pickForAgent)?.props.disabled, true)
    assert.equal(ui.find(agentMessage), null)
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: runHistory })
    assert.equal(ui.find(pickForAgent)?.props.disabled, false)
    await ui.press(pickForAgent)
    assert.ok(ui.find({ text: /On your phone or emulator, tap/ }))
    assert.equal(ui.find(pickForAgent), null)
    assert.ok(ui.find({ type: 'Button', text: 'Cancel' }))
    assert.deepEqual(calls.find((call) => call.name === 'flutter.widgetPicker.start')?.input, { workspaceId: 'app', packageName: '.', runId: 'run-id' })
    await ui.post('flutter.widgetPicker', selected)
    assert.equal(ui.find({ text: /On your phone or emulator, tap/ }), null)
    assert.ok(ui.find(pickForAgent))
    assert.ok(ui.find({ text: 'ElevatedButton' }))
    assert.ok(ui.find({ text: /lib\/screens\/login\.dart:142:12/ }))
    await ui.toggle(widgetDetails)
    // The path reads from the root element down to the selected widget.
    assert.ok(ui.find({ text: 'LoginScreen › Padding › ElevatedButton' }))
    await ui.select({ label: 'Widget parent' }, '2')
    assert.equal(ui.find({ type: 'Button', text: 'Open source' }), null, 'the selected parent has no source position')
    assert.ok(ui.find({ text: /LoginScreen/ }))
    await ui.select({ label: 'Widget parent' }, '0')
    await ui.press({ type: 'Button', text: 'Open source' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.openFile')?.input, { path: 'lib/screens/login.dart' })
    // Switching the parent keeps name, coordinates, the opened file and the exported annotation
    // pointing at one and the same candidate.
    await ui.select({ label: 'Widget parent' }, '1')
    assert.ok(ui.find({ text: /lib\/screens\/login\.dart:140:3/ }), 'the Padding candidate shows its own coordinates')
    await ui.type(agentMessage, 'Check this parent', { replace: true })
    await ui.toggle(messageOptions)
    await ui.press({ type: 'Button', text: 'Add annotation' })
    await ui.press({ type: 'Button', text: 'Copy for chat' })
    const paddingCopy = calls.filter((call) => call.name === 'flutter.widgetFeedback.copy').at(-1)
    assert.deepEqual(paddingCopy?.input.annotations[0], {
      id: paddingCopy?.input.annotations[0].id,
      intent: 'change',
      widgetName: 'Padding',
      source: { file: 'lib/screens/login.dart', line: 140, column: 3 },
      widgetPath: ['LoginScreen', 'Padding'],
      comment: 'Check this parent'
    })
    await ui.select({ label: 'Widget parent' }, '2')
    await ui.press({ type: 'Button', text: 'Add annotation' })
    await ui.press({ type: 'Button', text: 'Copy for chat' })
    const screenCopy = calls.filter((call) => call.name === 'flutter.widgetFeedback.copy').at(-1)
    assert.deepEqual(screenCopy?.input.annotations[1], {
      id: screenCopy?.input.annotations[1].id,
      intent: 'change',
      widgetName: 'LoginScreen',
      source: null,
      widgetPath: ['LoginScreen'],
      comment: 'Check this parent'
    })
    await ui.press({ type: 'IconButton', label: 'Cancel' })
    assert.equal(ui.find(agentMessage), null)
    assert.ok(calls.some((call) => call.name === 'flutter.widgetPicker.cancel'))
    await ui.emit('workspace.changed', { context: { ...context, workspaceId: 'other' } })
    assert.equal(ui.find(agentMessage), null)
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('editing keeps the original widget; draft copy and one-click send stay separate from the list', async () => {
  const ctx = { workspaceId: 'app', packageName: '.', runId: 'run-id' }
  const runHistory = { historyId: ctx.runId, count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  const selection = (generation: number, name: string) => ({ status: 'selected', context: ctx, generation, error: null,
    widget: { name, source: { file: 'lib/main.dart', line: generation, column: 3 }, parents: [] } })
  const { host, calls } = hostWith({
    'flutter.widgetPicker.state': () => selection(1, 'Button'),
    'flutter.widgetFeedback.copy': () => ({ message: 'Feedback copied.' }),
    'flutter.widgetFeedback.send': () => ({ message: 'Feedback accepted by the terminal.' })
  })
  const ui = await mount(panel, { host })
  const press = (text: string) => ui.press({ type: 'Button', text })
  const type = (text: string) => ui.type(agentMessage, text, { replace: true })
  const sent = (action: string) => calls.filter(call => call.name === `flutter.widgetFeedback.${action}`).at(-1)?.input.annotations
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: runHistory })
    await ui.post('flutter.widgetPicker', selection(1, 'Button'))
    await type('First')
    await press('Copy for chat')
    assert.equal(sent('copy')[0].widgetName, 'Button')
    await ui.toggle(messageOptions)
    await press('Add annotation')
    await ui.post('flutter.widgetPicker', selection(2, 'Text'))
    await type('Second')
    await press('Edit')
    await type('Revised')
    await press('Save annotation')
    await press('Copy for chat')
    const original = sent('copy')[0]
    assert.equal(original.widgetName, 'Button')
    assert.equal(original.source.line, 1)
    assert.equal(original.comment, 'Revised')
    assert.equal(ui.find(agentMessage)?.props.value, 'Second')
    await ui.post('flutter.sourcesRefreshed', { ...ctx, runId: 'other' })
    assert.ok(!ui.find({ text: /positions may be outdated/ }))
    await ui.post('flutter.sourcesRefreshed', ctx)
    assert.ok(ui.find({ text: /positions may be outdated/ }))
    await ui.select({ label: 'Copy or send' }, 'draft')
    await ui.post('flutter.widgetFeedback.agents', { workspaceId: 'app', status: 'ready', generation: 1, agents: [{ id: 'pi', label: 'Pi', agent: 'Pi', state: 'done', canSend: true, sessionId: 'session' }] })
    assert.ok(ui.find({ type: 'Select', label: 'AI agent' }), 'Orca must render the agent selector before a recipient is chosen')
    await ui.select({ type: 'Select', label: 'AI agent' }, 'pi')
    assert.equal(sent('send'), undefined)
    await press('Send to Agent')
    assert.equal(calls.filter(call => call.name === 'flutter.widgetFeedback.send').length, 1)
    assert.equal(sent('send').length, 1)
    assert.equal(sent('send')[0].widgetName, 'Text')
    assert.equal(sent('send')[0].comment, 'Second')
    await press('Copy for chat')
    assert.deepEqual(sent('copy'), [original])
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('widget feedback crosses picker, annotation and copy flows', async () => {
  const runHistory = { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  const waiting = { status: 'waiting', context: { workspaceId: 'app', packageName: '.', runId: 'run-id' }, generation: 1, widget: null, error: null }
  const selected = { status: 'selected', context: waiting.context, generation: 1, widget: { name: 'Button', source: { file: 'lib/main.dart', line: 12, column: 3 }, parents: [] }, error: null }
  const { host, calls } = hostWith({
    'flutter.widgetPicker.start': () => waiting,
    'flutter.widgetPicker.state': () => idlePicker,
    'flutter.widgetFeedback.copy': () => ({ message: 'Feedback copied.' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: runHistory })
    await ui.press(pickForAgent)
    await ui.post('flutter.widgetPicker', selected)
    await ui.type(agentMessage, 'Make the button wide', { replace: true })
    assert.ok(ui.find({ text: /Open Pi, Codex or Claude Code/ }))
    assert.equal(ui.find({ type: 'Button', text: 'Send to Agent' })?.props.disabled, true)
    assert.equal(ui.find({ type: 'Button', text: 'Copy for chat' })?.props.disabled, false)
    await ui.toggle(messageOptions)
    await ui.press({ type: 'Button', text: 'Add annotation' })
    assert.ok(ui.find({ text: 'Make the button wide' }))
    await ui.press({ type: 'Button', text: 'Copy for chat' })
    assert.equal(calls.filter((call) => call.name === 'flutter.widgetFeedback.copy').length, 1)
    assert.ok(ui.find({ text: 'Copied. Paste into your agent chat.' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('widget feedback draft survives tab changes and reopening the picker in one Run', async () => {
  const runHistory = { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  const contextWithRun = { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: runHistory }
  const waiting = { status: 'waiting', context: { workspaceId: 'app', packageName: '.', runId: 'run-id' }, generation: 1, widget: null, error: null }
  const selected = { status: 'selected', context: waiting.context, generation: 1, widget: { name: 'Text', source: { file: 'lib/main.dart', line: 8, column: 2 }, parents: [] }, error: null }
  const { host } = hostWith({ 'flutter.widgetPicker.start': () => waiting, 'flutter.widgetPicker.state': () => selected, 'flutter.widgetPicker.cancel': () => waiting })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', contextWithRun)
    await ui.press(pickForAgent)
    await ui.post('flutter.widgetPicker', selected)
    await ui.type(agentMessage, 'Keep this draft', { replace: true })
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'logs')
    await ui.select({ type: 'Tabs', label: 'Flutter areas' }, 'run')
    assert.equal(ui.find(agentMessage)?.props.value, 'Keep this draft')
    await ui.press(pickForAgent)
    await ui.post('flutter.widgetPicker', selected)
    assert.equal(ui.find(agentMessage)?.props.value, 'Keep this draft')
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('widget feedback remains bounded with long widget paths and multiline annotations', async () => {
  const long = 'VeryLongWidgetName'.repeat(20)
  const waiting = { status: 'waiting', context: { workspaceId: 'app', packageName: '.', runId: 'run-id' }, generation: 1, widget: null, error: null }
  const selected = { status: 'selected', context: waiting.context, generation: 1, widget: { name: long, source: { file: `lib/${'deep/'.repeat(20)}main.dart`, line: 12, column: 3 }, parents: Array.from({ length: 32 }, (_, index) => ({ name: `${long}-${index}`, source: null })) }, error: null }
  const { host } = hostWith({ 'flutter.widgetPicker.start': () => waiting, 'flutter.widgetPicker.state': () => idlePicker })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] } })
    await ui.press(pickForAgent)
    await ui.post('flutter.widgetPicker', selected)
    await ui.toggle(messageOptions)
    await ui.type(agentMessage, 'first line\nsecond line', { replace: true })
    await ui.press({ type: 'Button', text: 'Add annotation' })
    await ui.type(agentMessage, 'another annotation', { replace: true })
    await ui.press({ type: 'Button', text: 'Add annotation' })
    assert.ok(ui.find({ type: 'CodeView' }))
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('copy hands the prepared annotations to the worker without contacting an agent', async () => {
  const runHistory = { historyId: 'run-id', count: 0, firstId: null, lastId: null, evicted: 0, clearRevision: 0, records: [] }
  const waiting = { status: 'waiting', context: { workspaceId: 'app', packageName: '.', runId: 'run-id' }, generation: 1, widget: null, error: null }
  const selected = { status: 'selected', context: waiting.context, generation: 1, widget: {
    name: 'ElevatedButton', source: { file: 'lib/main.dart', line: 42, column: 12 },
    parents: [{ name: 'Column', source: { file: 'lib/main.dart', line: 30, column: 7 } }, { name: 'LoginScreen', source: null }]
  }, error: null }
  const { host, calls } = hostWith({
    'flutter.widgetPicker.start': () => waiting,
    'flutter.widgetPicker.state': () => idlePicker,
    'flutter.widgetFeedback.copy': () => ({ message: 'Feedback copied.' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, state: 'running', session: { title: 'Run', device: 'iPhone', mode: 'debug', canReload: true }, logHistory: runHistory })
    await ui.press(pickForAgent)
    await ui.post('flutter.widgetPicker', selected)
    await ui.toggle(widgetDetails)
    await ui.toggle(messageOptions)
    // The selected widget and its parent candidate become two annotations.
    await ui.type(agentMessage, 'The label is clipped', { replace: true })
    await ui.press({ type: 'Button', text: 'Add annotation' })
    await ui.select({ label: 'Widget parent' }, '1')
    await ui.type(agentMessage, 'Why is this column full width?', { replace: true })
    await ui.press({ type: 'Button', text: 'Add annotation' })
    // The previewed markdown keeps the root-to-selection path and carries no VM internals.
    const markdown = ui.find({ type: 'CodeView' })?.props.code as string
    assert.ok(markdown.includes('### 1. ElevatedButton'))
    assert.ok(markdown.includes('- File: lib/main.dart:42:12'))
    assert.ok(markdown.includes('- Widget path: LoginScreen > Column > ElevatedButton'))
    assert.ok(markdown.includes('### 2. Column'))
    assert.ok(markdown.includes('- Widget path: LoginScreen > Column'))
    assert.equal(markdown.includes('valueId'), false)
    assert.equal(markdown.includes('objectId'), false)
    assert.equal(markdown.includes('childIndex'), false)
    assert.equal(markdown.includes('SiblingText'), false)
    // Copy goes to the clipboard command only; no agent send RPC was issued.
    await ui.press({ type: 'Button', text: 'Copy for chat' })
    assert.equal(calls.filter((call) => call.name === 'flutter.widgetFeedback.copy').length, 1)
    assert.equal(calls.some((call) => call.name === 'flutter.widgetFeedback.send'), false)
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})

test('the native log stream shows bounded live lines and stops on demand', async () => {
  const { host, calls } = hostWith({
    'flutter.devices': { ...snapshot, devices: [{ id: 'emulator-5554', name: 'Android Emulator', platformType: 'android' }] },
    'flutter.startLogStream': (input: unknown) => ({ message: 'Streaming native errors from the emulator.' }),
    'flutter.stopLogStream': () => ({ message: 'Log stream stopped.' })
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.post('flutter.state', { ...snapshot, device: { id: 'emulator-5554', name: 'Android Emulator' } })
    await ui.toggle({ type: 'Collapsible', label: 'Tools' })
    await ui.toggle({ type: 'Collapsible', label: 'Native logs' })
    await ui.press({ type: 'Button', text: 'Stream native errors' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.startLogStream')?.input, { workspaceId: 'app', id: 'emulator-5554' })
    await ui.post('flutter.state', { ...snapshot, device: { id: 'emulator-5554', name: 'Android Emulator' },
      logStream: { state: 'running', source: 'Android device errors', lines: ['E/AndroidRuntime: crash'], dropped: 7, error: '' } })
    assert.ok(ui.find({ text: 'E/AndroidRuntime: crash' }))
    assert.ok(ui.find({ text: 'Android device errors · 7 older lines dropped' }))
    await ui.press({ type: 'Button', text: 'Stop stream' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.stopLogStream')?.input, { workspaceId: 'app' })
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

const TEST_RUN = {
  state: 'failed', failed: ['counter fails on purpose'], logs: ['Running tests…'],
  summary: { total: 4, passed: 2, failed: 1, skipped: 1, running: 0, time: 8229 },
  coverage: { files: [{ path: 'lib/main.dart', lines: 4, hit: 1, percent: 25 }], lines: 4, hit: 1, percent: 25 },
  scope: { name: null, files: null, failed: 0, coverage: true, device: null },
  files: [{
    key: 's0', kind: 'file', name: 'test/widget_test.dart', file: 'test/widget_test.dart', line: null, children: [
      { key: 'g3', kind: 'group', name: 'counter', fullName: 'counter', file: 'test/widget_test.dart', line: 5, children: [
        { key: 't4', kind: 'test', name: 'counter starts at zero', file: 'test/widget_test.dart', line: 6, state: 'passed', duration: 12, error: null, stack: null, prints: [] },
        { key: 't5', kind: 'test', name: 'counter fails on purpose', file: 'test/widget_test.dart', line: 7, state: 'failed', duration: 8, error: 'Expected: <2>\n  Actual: <1>\n', stack: 'test/widget_test.dart 7:35', prints: [] },
        { key: 't6', kind: 'test', name: 'counter skipped', file: 'test/widget_test.dart', line: 8, state: 'skipped', duration: null, error: null, stack: null, prints: [{ kind: 'skip', text: 'Skip: later' }], skip: 'later' }
      ] },
      { key: 't7', kind: 'test', name: 'top level passes', file: 'test/widget_test.dart', line: 11, state: 'passed', duration: 3, error: null, stack: null, prints: [{ kind: 'print', text: 'hello from test' }] }
    ]
  }]
}

test('the tests tab runs all or failed tests, shows the tree with results and runs one test from it', async () => {
  const { host, calls } = hostWith({ 'flutter.startTests': (input: unknown) => input })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.select({ type: 'Tabs' }, 'tests')
    assert.ok(ui.find({ text: '1 test files. Run them to see the tree.' }))
    await ui.press({ type: 'Button', text: 'Run all tests' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.startTests')?.input, { workspaceId: 'app', packageName: '.', scope: { files: ['test/widget_test.dart'] }, coverage: false, device: null })
    await ui.post('flutter.state', { ...snapshot, tests: TEST_RUN })
    assert.ok(ui.find({ text: '2 passed · 1 failed · 1 skipped · 4 tests' }))
    assert.ok(ui.find({ type: 'Tree', label: 'Tests' }))
    const items = JSON.stringify(ui.find({ type: 'Tree', label: 'Tests' })?.props.items)
    assert.ok(items.includes('"label":"starts at zero"'), 'the group prefix is not repeated inside the group')
    assert.equal(items.includes('counter starts at zero'), false)
    assert.ok(items.includes('"label":"top level passes"'))
    assert.ok(items.includes('"label":"fails on purpose","description":"failed · 8 ms"'))
    assert.ok(items.includes('"label":"test/widget_test.dart","description":"2/4"'))
    await ui.selectItem({ type: 'Tree', label: 'Tests' }, 't5')
    assert.ok(ui.find({ type: 'Collapsible', label: 'Selected test' }))
    assert.ok(ui.find({ text: /Expected: <2> Actual: <1>/ }))
    assert.ok(ui.find({ text: 'test/widget_test.dart 7:35' }))
    await ui.press({ type: 'Button', text: 'Run this test' })
    assert.deepEqual(calls.filter((call) => call.name === 'flutter.startTests').at(-1)?.input.scope, { files: ['test/widget_test.dart'], name: 'counter fails on purpose' })
    await ui.press({ type: 'Button', text: 'Rerun failed' })
    assert.deepEqual(calls.filter((call) => call.name === 'flutter.startTests').at(-1)?.input.scope, { failed: ['counter fails on purpose'] })
    assert.ok(ui.find({ type: 'Collapsible', label: 'Coverage 25%' }))
    await ui.toggle({ type: 'Collapsible', label: 'Coverage 25%' })
    assert.ok(ui.find({ type: 'ListItem', label: 'lib/main.dart' }))
    assert.ok(ui.find({ text: '1 of 4 lines covered' }))
    await ui.post('flutter.state', { ...snapshot, tests: { ...TEST_RUN, state: 'running', summary: { ...TEST_RUN.summary, running: 1 }, failed: [] } })
    assert.equal(ui.find({ type: 'Button', text: 'Run all tests' })?.props.disabled, true)
    assert.ok(ui.find({ type: 'Button', text: 'Cancel' }))
    await ui.press({ type: 'Button', text: 'Cancel' })
    assert.ok(calls.some((call) => call.name === 'flutter.cancelTests'))
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('the packages view lists dependencies, runs pub in a terminal and refreshes', async () => {
  const packages = [{ name: 'dio', dev: false, current: '5.8.0', upgradable: '5.9.0', latest: '5.9.0', update: 'compatible', discontinued: false, replacedBy: null, retracted: false, advisory: false },
    { name: 'lints', dev: true, current: '4.0.0', upgradable: '4.0.0', latest: '5.1.0', update: 'major', discontinued: false, replacedBy: null, retracted: false, advisory: true }]
  const { host, calls } = hostWith({ 'flutter.pubOutdated': () => ({ workspaceId: 'app', packages }) })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.press({ type: 'IconButton', label: 'Packages' })
    assert.ok(calls.some((call) => call.name === 'flutter.pubOutdated'))
    assert.ok(ui.find({ type: 'ListItem', label: 'dio', text: /5\.8\.0 → 5\.9\.0/ }))
    assert.ok(ui.find({ type: 'ListItem', label: 'lints', text: /4\.0\.0 → 5\.1\.0 · dev, security advisory/ }))
    await ui.press({ type: 'ListItem', label: 'dio' })
    assert.ok(ui.find({ type: 'Button', text: 'Upgrade' }))
    assert.equal(ui.find({ type: 'Button', text: 'Upgrade to latest major' }), null)
    await ui.press({ type: 'ListItem', label: 'lints' })
    assert.ok(ui.find({ type: 'Button', text: 'Upgrade to latest major' }))
    await ui.press({ type: 'Button', text: 'Upgrade to latest major' })
    assert.deepEqual(calls.find((call) => call.name === 'flutter.pub')?.input, { action: 'major', names: ['lints'], dev: false })
    await ui.type({ type: 'Input', label: 'Add a package' }, 'build_runner')
    await ui.toggle({ type: 'Checkbox', label: 'Add as a dev dependency' })
    await ui.press({ type: 'IconButton', label: 'Add' })
    assert.deepEqual(calls.filter((call) => call.name === 'flutter.pub').at(-1)?.input, { action: 'add', names: ['build_runner'], dev: true })
    assert.ok(ui.find({ text: 'flutter pub upgrade dio' }))
    await ui.press({ type: 'IconButton', label: 'Back to the tabs' })
    assert.ok(ui.find({ type: 'Tabs', label: 'Flutter areas' }))
    assert.deepEqual(ui.errors, [])
    assert.deepEqual(ui.warnings, [])
  } finally { ui.unmount() }
})

test('integration tests run on a chosen device only; host tests never take a device', async () => {
  const files = ['test/a_test.dart', 'integration_test/app_test.dart']
  const { host, calls } = hostWith({
    'flutter.tests': { workspaceId: 'app', files, run: null },
    'flutter.startTests': (input: { scope: unknown; device: string | null }) => input
  })
  const ui = await mount(panel, { host })
  try {
    await ui.emit('workspace.changed', { context })
    await ui.select({ type: 'Tabs' }, 'tests')
    assert.ok(ui.find({ type: 'Button', text: 'Run host tests' }))
    assert.equal(ui.find({ type: 'Button', text: 'Run integration tests' })?.props.disabled, true, 'a device is needed first')
    await ui.press({ type: 'Button', text: 'Run host tests' })
    const hostRun = calls.filter((call) => call.name === 'flutter.startTests').at(-1)?.input
    assert.deepEqual(hostRun.scope, { files: ['test/a_test.dart'] })
    assert.equal(hostRun.device, null)
    await ui.select({ label: 'Device for integration tests' }, 'ios')
    assert.equal(ui.find({ type: 'Button', text: 'Run integration tests' })?.props.disabled, false)
    await ui.press({ type: 'Button', text: 'Run integration tests' })
    const deviceRun = calls.filter((call) => call.name === 'flutter.startTests').at(-1)?.input
    assert.deepEqual(deviceRun.scope, { files: ['integration_test/app_test.dart'] })
    assert.equal(deviceRun.device, 'ios')
    const [file] = TEST_RUN.files
    const [group, top] = file.children
    const runningFile = { ...file, children: [{ ...group, children: group.children.map((node, i) => (i === 0 ? { ...node, state: 'running', duration: null } : node)) }, top] }
    await ui.post('flutter.state', { ...snapshot, tests: { ...TEST_RUN, state: 'running', files: [runningFile], failed: [] } })
    const items = JSON.stringify(ui.find({ type: 'Tree', label: 'Tests' })?.props.items)
    assert.ok(items.includes('"description":"1/4 · 1 running"') && items.includes('"description":"0/3 · 1 running"'), 'a group still running says so instead of looking passed')
    assert.deepEqual(ui.errors, [])
  } finally { ui.unmount() }
})
