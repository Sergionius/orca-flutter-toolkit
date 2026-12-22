import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile) as unknown as (file: string, args: string[], options: { timeout: number; windowsHide: boolean }) => Promise<{ stdout: string }>
const ORCA_CLIS = [process.env.ORCA_CLI, '/Applications/Orca.app/Contents/Resources/bin/orca', 'orca'].filter((value): value is string => Boolean(value))

async function orcaCli(args: string[]): Promise<string> {
  let last: unknown
  for (const cli of ORCA_CLIS) {
    try { return (await execFileAsync(cli, args, { timeout: 20_000, windowsHide: true })).stdout }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; last = error }
  }
  throw last ?? new Error('orca CLI not found')
}

export class TabUnavailable extends Error {
  externalUrl: string | undefined
  constructor(url: string, disabled: boolean) {
    super(disabled ? 'Agent Browser Use is off in Orca.' : 'Orca could not open a browser tab.')
    try {
      const target = new URL(url)
      if (target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && target.port && !target.username && !target.password) this.externalUrl = target.href
    } catch { /* malformed URL */ }
  }
}

async function titleTab(pageId: string, worktree: string | null | undefined, title: string): Promise<void> {
  const where = worktree ? ['--worktree', `path:${worktree}`] : []
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 750))
    const reply = JSON.parse(await orcaCli(['tab', 'list', ...where, '--json']))
    const tab = (reply.result?.tabs ?? []).find((item: { browserPageId: string; loaded: boolean; active: boolean }) => item.browserPageId === pageId)
    if (!tab) return
    if (!tab.loaded) continue
    if (!tab.active) await orcaCli(['tab', 'switch', '--page', pageId, ...where])
    const expression = `(() => { const t = ${JSON.stringify(title)}; const set = () => { if (document.title !== t) document.title = t }; set(); new MutationObserver(set).observe(document.head, { childList: true, subtree: true, characterData: true }) })()`
    await orcaCli(['eval', '--expression', expression, ...where])
    return
  }
}

export async function openOrcaTab(url: string, opts: { split?: string; worktree?: string | null; title?: string } = {}, cli = orcaCli): Promise<void> {
  const args = ['tab', 'create', '--url', url, '--json', ...(opts.split ? ['--split', opts.split] : []), ...(opts.worktree ? ['--worktree', `path:${opts.worktree}`] : [])]
  try {
    const reply = JSON.parse(await cli(args))
    if (!reply.ok) throw new Error(reply.error?.code as string)
    if (opts.title && reply.result?.browserPageId && cli === orcaCli) void titleTab(reply.result.browserPageId, opts.worktree, opts.title).catch(() => {})
  } catch (error) {
    const err = error as Error & { stdout?: unknown; stderr?: unknown }
    const disabled = [err.stdout, err.stderr, err.message].some((text) => typeof text === 'string' && text.includes('browser_use_disabled'))
    throw new TabUnavailable(url, disabled)
  }
}
