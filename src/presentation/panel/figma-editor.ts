import { compareHint } from './shared/compare.ts'
import { resolveLanguage, translate } from '../../i18n.ts'
import { compareImages } from '../../domain/figma/compare.ts'
import type { CompareReply, CompareInput } from '../../contracts/figma.ts'
import type { WidgetFeedbackAgentsSnapshot } from '../../contracts/widget-feedback.ts'

const language = resolveLanguage(orca.locale, await orca.settings.get('panelLanguage').catch(() => 'auto'))
const t = (text: string) => translate(text, language)
const style = document.createElement('style')
style.textContent = `body{margin:0;font:13px system-ui;color:var(--orca-foreground);background:var(--orca-background)}
header,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px;border-bottom:1px solid #8885}
input,button,select{font:inherit;color:inherit;border:1px solid #8886;border-radius:6px;padding:6px;background:#8881} html.dark{color-scheme:dark}
button{cursor:pointer} button:disabled{opacity:.5} input[type=url]{flex:1;min-width:190px}main{display:flex;align-items:start;gap:12px;padding:12px}figure{margin:0;flex:1;min-width:0}canvas{width:100%;height:auto}figcaption{padding:0 0 8px}footer{overflow-wrap:anywhere}`
document.head.append(style)
function add<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, label = '') {
  const el = document.createElement(tag); el.textContent = label; parent.append(el); return el
}
const credentials = add('header', document.body)
const token = add('input', credentials); token.type = 'password'; token.placeholder = t('Figma token'); token.autocomplete = 'off'
const tools = add('header', document.body)
const url = add('input', tools); url.type = 'url'; url.placeholder = t('Figma frame URL')
const controls = add('header', document.body)
const mode = add('select', controls)
for (const label of [t('Side by side'), t('Overlay'), t('Difference')]) mode.add(new Option(label))
const opacity = add('input', controls); opacity.type = 'range'; opacity.value = '50'; opacity.title = t('Overlay')
const agents = add('select', controls)
const status = add('footer', document.body)
const view = add('main', document.body)
let marker = '', revision = '', runId = '', workspaceId = '', generation = 0, pending = false, busy = false
let result: ReturnType<typeof compareImages> | undefined
let images: {design: HTMLCanvasElement; screen: HTMLCanvasElement; diff: HTMLCanvasElement} | undefined
const call = (input: CompareInput) => orca.plugin.request('flutter.compare', input, { timeoutMs: 65000 }) as Promise<CompareReply>
async function execute(work: () => Promise<void>) {
  if (busy) return
  busy = true
  try { await work() } catch (error) { status.textContent = error instanceof Error ? error.message : t('Unavailable') }
  finally { busy = false; if (pending && revision) { pending = false; void execute(() => capture(true)) } }
}
function button(row: HTMLElement, label: string, work: () => Promise<void>) {
  const el = add('button', row, label); el.onclick = () => void execute(work); return el
}
button(credentials, t('Save token'), async () => {
  const value = token.value.trim(); token.value = ''
  if (!value || (await orca.host.call('secrets.protection', {})).status !== 'os-keyring') throw new Error(t('Secure storage unavailable or token empty.'))
  await orca.secrets.set('figmaToken', value); status.textContent = t('Token saved')
})
button(credentials, t('Delete token'), async () => { token.value = ''; await orca.secrets.delete('figmaToken'); reset(); status.textContent = t('Token deleted') })
button(tools, t('Compare'), () => capture(false))
const again = button(tools, t('Capture again'), () => capture(true))
async function recipients() {
  const id = workspaceId, previous = agents.value
  const list = await orca.plugin.request('flutter.widgetFeedback.agents', {workspaceId: id}) as WidgetFeedbackAgentsSnapshot
  if (id !== workspaceId || list.workspaceId !== id) return
  agents.replaceChildren(new Option(t('Select an agent'), ''))
  for (const agent of list.agents) if (agent.canSend) agents.add(new Option(agent.label, agent.id))
  if (previous) agents.value = previous
}
button(controls, t('Refresh status'), recipients)
const send = button(controls, t('Send to Agent'), async () => {
  if (!result || !agents.value) { status.textContent = t('Select an agent'); return }
  const reply = await call({marker, action:'send', revision, agentId:agents.value, differing: result.differingPixels, total: result.totalPixels})
  if (reply.accepted) status.textContent = t('Feedback accepted by the terminal.')
})
function reset() {
  generation++; revision = ''; result = undefined; images = undefined; pending = false
  send.disabled = again.disabled = true; view.replaceChildren(); status.textContent = ''
}
function canvas(w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c
}
async function load(side: 'screen' | 'design', version: string, epoch: number) {
  const parts: ArrayBuffer[] = []
  let offset = 0
  while (true) {
    const reply = await call({marker, action:'read', revision:version, side, offset})
    if (generation !== epoch || !reply.chunk) throw new Error(t('Unavailable'))
    const bytes = Uint8Array.from(atob(reply.chunk), ch => ch.charCodeAt(0))
    parts.push(bytes.buffer); offset += bytes.length
    if (!reply.more) break
  }
  return createImageBitmap(new Blob(parts, {type:'image/png'}))
}
function draw() {
  view.replaceChildren(); opacity.hidden = mode.selectedIndex !== 1
  if (!images) return
  const {design,screen,diff} = images
  const show = (name:string, c:HTMLCanvasElement) => { const box = add('figure',view); add('figcaption',box,name); box.append(c) }
  if (mode.selectedIndex === 0) { show('Figma', design); show('Flutter', screen) }
  else if (mode.selectedIndex === 2) show(t('Difference'),diff)
  else {
    const mix = canvas(diff.width,diff.height), ctx = mix.getContext('2d')!
    ctx.drawImage(screen,0,0); ctx.globalAlpha = Number(opacity.value)/100; ctx.drawImage(design,0,0)
    show(`${t('Overlay')} · ${opacity.value}%`,mix)
  }
}
mode.onchange = opacity.oninput = draw
async function capture(reuse:boolean) {
  const epoch = ++generation
  send.disabled = true; status.textContent = t('Loading…')
  if (!reuse) {
    const context = await call({marker, action:'context'})
    if (epoch !== generation) return
    if (context.tokenState !== 'saved' || !context.runId || !url.value.trim()) { guide(context); return }
    runId = context.runId; workspaceId = context.workspaceId
  }
  const reply = await call({marker, runId, action:'capture', ...(reuse ? {revision} : {url:url.value.trim()})})
  if (epoch !== generation || !reply.revision) return
  const [a,b] = await Promise.all([load('design',reply.revision,epoch),load('screen',reply.revision,epoch)])
  try {
    if (epoch !== generation) return
    const w = a.width, h = Math.round(b.height*w/b.width), height = Math.max(a.height,h)
    if (h < 1 || height > 8192 || w*height > 16000000) throw new Error(t('Unsupported image size'))
    const design = canvas(w,height), screen = canvas(w,height), diff = canvas(w,height)
    const pixels = (c:HTMLCanvasElement, img:ImageBitmap, size:number) => {
      const ctx = c.getContext('2d')!; ctx.drawImage(img,0,0,w,size)
      return ctx.getImageData(0,0,w,height)
    }
    const left = pixels(design,a,a.height), right = pixels(screen,b,h)
    result = compareImages({width:w,height,bytes:new Uint8Array(left.data.buffer)}, {width:w,height,bytes:new Uint8Array(right.data.buffer)})
    for (let i=0;i<left.data.length;i+=4) {
      const alpha = Math.abs(left.data[i+3]-right.data[i+3])
      for (let j=i;j<i+3;j++) left.data[j] = Math.max(alpha,Math.abs(left.data[j]-right.data[j]))
      left.data[i+3] = 255
    }
    diff.getContext('2d')!.putImageData(left,0,0)
    images = {design,screen,diff}; revision = reply.revision; url.value = reply.url ?? url.value
    const widget = reply.widget
    status.textContent = `Figma ${w}×${a.height} · Flutter ${b.width}×${b.height} → ${w}×${h} · ${t('Difference')}: ${(100*result.differenceRatio).toFixed(2)}%` + (widget ? ` · ${widget.name}: ${widget.width}×${widget.height} dp` : '')
    send.disabled = again.disabled = false; draw()
    await recipients().catch(() => {})
  } finally { a.close(); b.close() }
}
function guide(context: CompareReply) {
  if (context.tokenState === 'missing') token.focus()
  status.textContent = compareHint(t, context.tokenState, !!context.runId)
}
function initialize() {
  reset(); url.value = ''; agents.replaceChildren(); workspaceId = runId = ''
  const epoch = generation
  if (!marker) return
  void call({action:'context',marker}).then(context => {
    if (epoch !== generation) return
    workspaceId = context.workspaceId; runId = context.runId; url.value = context.url ?? ''
    guide(context)
  }).catch(() => { status.textContent = t('Open Figma Compare from the current Run.') })
}
reset(); draw()
orca.document?.onDidChange(doc => { marker = doc.content.kind === 'text' ? doc.content.text : ''; initialize() })
orca.on('workspace.changed', initialize)
orca.plugin.on('flutter.sourcesRefreshed', payload => {
  const event = payload as {runId:string; workspaceId:string}
  if (!revision || runId !== event.runId || workspaceId !== event.workspaceId) return
  if (busy) pending = true
  else void execute(() => capture(true))
})
orca.plugin.on('flutter.state', payload => {
  const state = payload as {workspaceId:string; session?:unknown; logHistory?:{historyId:string}}
  if (state.workspaceId !== workspaceId) return
  const next = state.session ? state.logHistory?.historyId : ''
  if (next !== undefined && next !== runId) {
    reset(); runId = next
    const epoch = generation
    void call({action:'context',marker}).then(context => {
      if (epoch === generation) guide(context)
    }).catch(() => { if (epoch === generation) status.textContent = t('Open Figma Compare from the current Run.') })
  }
})
