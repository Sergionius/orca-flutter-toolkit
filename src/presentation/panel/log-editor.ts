// Isolated custom editor. The document is only an opaque workspace/package marker.
import type { RunLogClearInput, RunLogPage, RunLogRecord } from '../../contracts/run-logs.ts'
import type { CommandOutput } from '../../contracts/commands.ts'

import { resolveLanguage, translate } from '../../i18n.ts'

const language = resolveLanguage(orca.locale, await orca.settings.get('panelLanguage').catch(() => 'auto'))
const t = (text: string) => translate(text, language)
const style = document.createElement('style')
style.textContent = `
  * { box-sizing:border-box }
  body { margin:0; height:100vh; display:flex; flex-direction:column; color:var(--orca-foreground); background:var(--orca-background); font:13px system-ui }
  header, footer { display:flex; align-items:center; flex-wrap:wrap; gap:7px; padding:9px 12px; border-bottom:1px solid #8884 }
  footer { border:0; border-top:1px solid #8884; font-size:12px; opacity:.8 }
  button,input,select { color:inherit; font:inherit; background:#8881; border:1px solid #8885; border-radius:6px; padding:5px 9px; min-height:30px }
  input { flex:1; min-width:110px }
  button { cursor:pointer } button:hover,button[aria-pressed=true] { background:#8883 } button:disabled { opacity:.45; cursor:default }
  main { flex:1; min-height:0; overflow:auto; padding:6px 0; font:13px/1.55 ui-monospace,Menlo,monospace; user-select:text }
  .row { display:grid; grid-template-columns:9ch 8ch 1fr; gap:8px; padding:2px 12px; white-space:pre-wrap; overflow-wrap:anywhere }
  .row:hover { background:#8881 } time { opacity:.6 } .level { opacity:.75; font-size:11px; line-height:20px }
  .error { color:light-dark(#a52222,#ff9289) } .warning { color:light-dark(#875600,#efc475) }
  a { color:light-dark(#135ba6,#86c2ff); cursor:pointer; text-decoration:underline }
  html.dark { color-scheme:dark } html.light { color-scheme:light }
  @media(max-width:520px) { .row { grid-template-columns:9ch 1fr } .level { display:none } }
`
document.head.append(style)
const header = document.createElement('header')
const output = document.createElement('main')
output.tabIndex = 0
const status = document.createElement('footer')
document.body.append(header, output, status)
const search = document.createElement('input')
search.type = 'search'
search.placeholder = t('Search logs')
search.setAttribute('aria-label', search.placeholder)
const level = document.createElement('select')
level.setAttribute('aria-label', t('Log level'))
for (const [value, label] of [['', t('All levels')], ['info', t('Info')], ['warning', t('Warnings')], ['error', t('Errors')]]) {
  level.add(new Option(label, value))
}
header.append(search, level)
function button(label: string, action: () => void) {
  const control = document.createElement('button')
  control.textContent = label
  control.onclick = action
  header.append(control)
  return control
}
let scope: RunLogClearInput | null = null
let revision = 0
let rows: RunLogRecord[] = []
let follow = true, paused = false, pretty = true
let shown = 0
const pause = button(t('Pause'), () => {
  paused = !paused
  pause.textContent = paused ? t('Resume') : t('Pause')
  pause.setAttribute('aria-pressed', String(paused))
  if (!paused) refresh()
})
const json = button('JSON', () => {
  pretty = !pretty; json.setAttribute('aria-pressed', String(pretty)); render()
})
json.setAttribute('aria-pressed', 'true')
const bottom = button(t('↓ Latest'), () => { follow = true; scrollToEnd() })
const copy = button(t('Copy'), () => void command('flutter.copyRunLogs'))
const clear = button(t('Clear'), () => void command('flutter.clearRunLogs'))
function scrollToEnd() { output.scrollTop = output.scrollHeight; bottom.disabled = true }
output.onscroll = () => {
  follow = output.scrollHeight - output.clientHeight - output.scrollTop < 6
  bottom.disabled = follow
}
function format(message: string) {
  if (!pretty) return message
  const start = message.search(/[{\[]/)
  if (start < 0) return message
  try { return message.slice(0, start) + JSON.stringify(JSON.parse(message.slice(start)), null, 2) }
  catch { return message }
}
function appendText(parent: HTMLElement, message: string) {
  // Treat application output as text, never as HTML or a navigation target for this frame.
  for (const part of message.split(/(https?:\/\/[^\s"'<>]+)/gi)) {
    if (!/^https?:\/\//i.test(part) || !orca.shell) { parent.append(part); continue }
    const link = document.createElement('a')
    link.textContent = part; link.href = '#'
    link.onclick = event => {
      event.preventDefault()
      void orca.shell?.openExternal(part).catch(() => { status.textContent = t('Cannot open URL') })
    }
    parent.append(link)
  }
}
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
function render(additions?: RunLogRecord[]) {
  if (!additions) { output.replaceChildren(); shown = 0 }
  const needle = search.value.trim().toLocaleLowerCase()
  const fragment = document.createDocumentFragment()
  for (const row of additions ?? rows) {
    if ((level.value && level.value !== row.level) || (needle && !row.message.toLocaleLowerCase().includes(needle))) continue
    const line = document.createElement('div')
    line.className = `row ${row.level}`; line.dataset.id = String(row.id)
    const time = document.createElement('time'); time.textContent = clock.format(row.timestamp)
    const badge = document.createElement('span'); badge.className = 'level'; badge.textContent = row.level.toUpperCase()
    const text = document.createElement('span'); appendText(text, format(row.message))
    line.append(time, badge, text); fragment.append(line); shown++
  }
  output.append(fragment)
  status.textContent = scope ? `${shown} / ${rows.length} · ${scope.packageName ?? 'Flutter'}` : t('Waiting for this package’s Flutter session')
  copy.disabled = !shown; clear.disabled = !rows.length
  if (follow) scrollToEnd()
}
search.oninput = level.onchange = () => render()
search.setAttribute('aria-keyshortcuts', 'Meta+F Control+F')
// Keep shortcuts inside this editor. Physical keys also work with a Cyrillic layout.
window.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey || event.shiftKey) return
  const shortcut = event.metaKey !== event.ctrlKey
  const key = event.key.toLowerCase()
  if (shortcut && (event.code === 'KeyF' || key === 'f')) {
    event.preventDefault()
    event.stopPropagation()
    search.focus()
    search.select()
  } else if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && (document.activeElement === search || search.value)) {
    event.preventDefault()
    event.stopPropagation()
    search.value = ''
    render()
    output.focus({ preventScroll: true })
  } else if (shortcut && (event.code === 'KeyA' || key === 'a') && document.activeElement !== search && document.activeElement !== level) {
    event.preventDefault()
    event.stopPropagation()
    window.getSelection()?.selectAllChildren(output)
  }
}, { capture: true })

async function command(name: 'flutter.clearRunLogs' | 'flutter.copyRunLogs') {
  if (!scope || !rows.length) return
  const target = scope
  try {
    if (name === 'flutter.copyRunLogs') {
      const filter = { ...(search.value.trim() ? { text: search.value.trim() } : {}), ...(level.value ? { level: level.value } : {}) }
      await orca.plugin.request(name, { ...target, fromId: rows[0].id, toId: rows[rows.length - 1].id, filter })
      status.textContent = t('Logs copied.')
    } else {
      await orca.plugin.request(name, target)
      refresh()
    }
  } catch { status.textContent = t('Operation failed') }
}

let marker = '', busy = false, pending = false, generation = 0
function reset() {
  generation++; rows = []; scope = null; follow = true; render()
}
async function update() {
  const ticket = generation
  const ctx = await orca.plugin.request('flutter.logEditorContext', { marker }) as CommandOutput<'flutter.logEditorContext'>
  if (ticket !== generation) return
  if (scope?.runId !== ctx.scope?.runId || revision !== ctx.clearRevision) {
    rows = []; scope = ctx.scope; revision = ctx.clearRevision; follow = true; render()
  }
  if (!scope || paused || ctx.lastId === null) return
  let afterId = rows.at(-1)?.id ?? 0
  while (afterId < ctx.lastId) {
    const page = await orca.plugin.request('flutter.runLogs', { ...scope, limit: 100, afterId }) as RunLogPage
    if (ticket !== generation || paused || page.historyId !== scope.runId || page.clearRevision !== revision) return
    const first = page.firstId ?? Infinity
    rows = rows.filter(row => row.id >= first)
    while (output.firstElementChild && Number(output.firstElementChild.getAttribute('data-id')) < first) {
      output.firstElementChild.remove(); shown--
    }
    rows.push(...page.records); render(page.records)
    if (!page.hasNext || page.pageLastId === null || page.pageLastId <= afterId) break
    afterId = page.pageLastId
  }
}
function refresh() {
  if (!marker) return
  if (busy) { pending = true; return }
  busy = true
  void update().catch(() => { status.textContent = t('Cannot read logs. Waiting for the session…') })
    .finally(() => { busy = false; if (pending) { pending = false; refresh() } })
}
render()
orca.document?.onDidChange(doc => {
  reset()
  marker = doc.content.kind === 'text' && /^[a-f0-9]{64}$/.test(doc.content.text) ? doc.content.text : ''
  if (marker) refresh()
  else status.textContent = t('Open Flutter Logs from the Flutter panel.')
})
orca.plugin.on('flutter.state', refresh)
orca.on('workspace.changed', () => { reset(); refresh() })
window.addEventListener('focus', refresh)
