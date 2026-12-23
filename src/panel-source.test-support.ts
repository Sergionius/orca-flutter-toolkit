import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEVTOOLS_PAGES } from './domain/devtools/pages.ts'

type PanelSource = { path: string; text: string }

const here = fileURLToPath(new URL('.', import.meta.url))
const entry = join(here, 'panel.tsx')
const presentation = join(here, 'presentation', 'panel')

function filesUnder(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? filesUnder(path) : [path]
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

function isPanelModule(path: string): boolean {
  return /\.tsx?$/.test(path) && !/\.(?:test|check|test-support)\.[^.]+$/.test(path)
}

/** Production panel sources only; tests, checks, dictionaries and worker helpers are deliberately excluded. */
export function panelSources(): PanelSource[] {
  const paths = [entry, ...filesUnder(presentation)].filter(isPanelModule)
  return paths.map((path) => ({ path, text: readFileSync(path, 'utf8') }))
}

export function panelSourceText(): string {
  return panelSources().map(({ text }) => text).join('\n')
}

export function panelTexts(): string[] {
  const source = panelSourceText()
  const texts = new Set([...source.matchAll(/(?<![A-Za-z])t\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]))
  const devToolsTitles = new Set(DEVTOOLS_PAGES.map((page) => page.title))
  for (const m of source.matchAll(/\btitle:\s*'([^']+)'/g)) if (!devToolsTitles.has(m[1])) texts.add(m[1])
  for (const block of source.matchAll(/SETTING_(?:TITLES|DESCRIPTIONS)\s*:[\s\S]*?\n}/g)) {
    for (const m of block[0].matchAll(/:\s*'([^']+)'/g)) texts.add(m[1])
  }
  for (const m of source.matchAll(/\b(?:title|label|placeholder)="([^"{}]+)"/g)) {
    if (!/^[\w-]*[./][\w./-]*$/.test(m[1])) texts.add(m[1])
  }
  for (const name of ['error', 'running', 'building', 'cancelling', 'idle', 'stopping', 'starting', 'reloading', 'restarting', 'loading', 'debug', 'profile', 'release']) {
    texts.add(name.charAt(0).toUpperCase() + name.slice(1))
  }
  for (const name of ['passed', 'failed', 'skipped', 'running', 'success', 'cancelled']) texts.add(name)
  return [...texts]
}

export function panelRpcRequests(): string[] {
  return [...panelSourceText().matchAll(/(?:rpc|plugin)\.request\('([^']+)'/g)].map((m) => m[1])
}

export function panelActionIds(): string[] {
  const source = panelSourceText()
  return [
    ...source.matchAll(/act\('([^']+)'\)/g),
    ...source.matchAll(/\{ id: '([^']+)', title:/g)
  ].map((m) => m[1])
}

export function panelUsesSharedDevToolsPages(): boolean {
  return /DEVTOOLS_PAGES as SHARED_DEVTOOLS_PAGES/.test(panelSourceText())
}

export function panelUsesSharedConfigurationForm(): boolean {
  const source = panelSourceText()
  return /from ['"]\.\/domain\/configuration\/form\.ts['"]/.test(source) &&
    !/presentation\/panel\/configuration\/form/.test(source)
}

export function exportedPanelEntrypoints(): { setup: boolean; defaultComponent: boolean } {
  const source = panelSourceText()
  return {
    setup: /export function setup\s*\(/.test(source),
    defaultComponent: /export default function Panel\s*\(/.test(source)
  }
}
