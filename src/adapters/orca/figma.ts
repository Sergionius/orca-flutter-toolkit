import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { OrcaAPI } from '../../orca-ambient.ts'
import type { ManagedRun } from '../../application/run/ports.ts'
import type { CompareInput, CompareReply } from '../../contracts/figma.ts'
import { parseFigmaFrameUrl } from '../../domain/figma/frame.ts'
import { pngSize } from '../node/image-file.ts'
import { openEditorFile, prepareLogEditor } from './editor.ts'

const limit = 10 * 1024 * 1024
async function download(url: string, token?: string) {
  const max = token ? 128 * 1024 : limit
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000), headers: token ? { 'X-Figma-Token': token } : {} })
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > max) throw new Error('Export unavailable')
  const reader = res.body.getReader(), chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > max) throw new Error('Export too large')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  return Buffer.concat(chunks)
}

export async function exportFrame(raw: string, host: OrcaAPI['host'], get = download) {
  const frame = parseFigmaFrameUrl(raw)
  if ((await host.call('secrets.protection', {})).status !== 'os-keyring') throw new Error('Secure storage unavailable.')
  const {value} = await host.call('secrets.get', {key: 'figmaToken'})
  if (!value) throw new Error('Save your Figma token first.')
  const node = frame.nodeId.replace('-', ':')
  try {
    const reply = await get(`https://api.figma.com/v1/images/${frame.fileKey}?ids=${encodeURIComponent(node)}&format=png&scale=1`, value)
    const url = new URL(JSON.parse(reply.toString('utf8')).images[node])
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:[a-z0-9.-]+\.figma\.com|figma-[a-z0-9-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com)$/.test(url.hostname)) throw new Error('Invalid CDN')
    const design = await get(url.href)
    pngSize(design)
    return { design, url: frame.url }
  } catch { throw new Error('Figma export failed. Check frame, permissions and image size.') }
}

type Pair = { design: Buffer; screen: Buffer; url: string; revision: string; run: ManagedRun }
export function createCompare(orca: OrcaAPI, ports: {
  workspace(): Promise<{id:string; path:string|null; workspaceRoot:string|null}>
  marker(): string | null
  run(): ManagedRun | null
  allowed(): Promise<boolean>
  widget(): CompareReply['widget']
  send(workspace: string, agent: string, text: string, guard: () => boolean): Promise<{accepted:boolean}>
}) {
  let pair: Pair | undefined, sequence = 0
  const reset = () => { sequence++; pair = undefined }
  async function tokenState() {
    try {
      if ((await orca.host.call('secrets.protection', {})).status !== 'os-keyring') return 'unavailable' as const
      return (await orca.host.call('secrets.get', {key: 'figmaToken'})).value ? 'saved' as const : 'missing' as const
    } catch { return 'unavailable' as const }
  }
  async function open(workspaceId: string) {
    const token = await tokenState()
    if (token !== 'saved') return {message: null, tokenState: token, running: false}
    const marker = ports.marker(), ws = await ports.workspace()
    if (!marker || !ws.path || !ws.workspaceRoot || ws.id !== workspaceId) throw new Error('Select a local Flutter project first.')
    const target = await prepareLogEditor(ws.workspaceRoot, ws.path, marker, 'compare')
    if (marker !== ports.marker()) throw new Error('Workspace changed. Try again.')
    await openEditorFile(orca, ws.id, target.file, target.relativePath)
    return {message: null, tokenState: token, running: !!ports.run()?.started}
  }
  async function request(input: CompareInput): Promise<CompareReply> {
    const run = ports.run()
    if (ports.marker() !== input.marker) throw new Error('Open Figma Compare from the current Run.')
    if (input.action === 'context') {
      const ws = await ports.workspace()
      const token = await tokenState()
      if (ports.marker() !== input.marker) throw new Error('Workspace changed. Try again.')
      const active = ports.run()
      return { workspaceId: ws.id, runId: active?.started && !active.done ? active.history.id : '', tokenState: token, url: pair && pair.run === active ? pair.url : undefined, widget: ports.widget() }
    }
    if (!run?.workspaceId || !run.started || run.done || (input.action === 'capture' && input.runId !== run.history.id)) throw new Error('Start a Flutter Run first.')
    const base = { workspaceId: run.workspaceId, runId: run.history.id }
    const current = () => run === ports.run() && !run.done
    if (!await ports.allowed() || !current()) throw new Error('Screenshots disabled or Run changed.')
    if (input.action === 'capture') {
      const id = ++sequence
      const frame = input.url ? await exportFrame(input.url, orca.host) : pair
      if (!frame || (!input.url && (pair?.revision !== input.revision || pair?.run !== run)) || !current() || !run.captureScreenshot || id !== sequence) throw new Error('Select a frame first.')
      const shot = await run.captureScreenshot()
      const screen = await readFile(shot.path)
      pngSize(screen)
      if (!await ports.allowed() || !current() || id !== sequence || screen.length > limit) throw new Error('Comparison expired.')
      if (pair?.run !== run) void run.closed.then(() => { if (pair?.run === run) reset() })
      pair = {run, screen, design: frame.design, url: frame.url, revision: randomUUID()}
      return { ...base, revision: pair.revision, url: pair.url, widget: ports.widget() }
    }
    const saved = pair
    if (!saved || saved.run !== run || input.revision !== saved.revision) throw new Error('Comparison expired.')
    if (input.action === 'read') {
      const bytes = saved[input.side], end = input.offset + 96 * 1024
      return { ...base, chunk: bytes.subarray(input.offset, end).toString('base64'), more: end < bytes.length }
    }
    if (!run.writeArtifact) throw new Error('Image sharing unavailable.')
    const design = await run.writeArtifact('design.png', saved.design)
    const screen = await run.writeArtifact('flutter.png', saved.screen)
    const valid = () => current() && saved === pair
    if (!await ports.allowed() || !valid()) throw new Error('Comparison expired.')
    const text = `Compare the local Figma export ${design.path} with Flutter ${screen.path}. ${input.differing}/${input.total} pixels differ at matched width. Review the differences and correct the UI.`
    return { ...base, ...await ports.send(base.workspaceId, input.agentId, text, valid) }
  }
  return {open, request, reset}
}
