import type { TokenState } from '../../../contracts/figma.ts'

export function compareHint(t: (key: string) => string, token: TokenState | undefined, running: boolean) {
  if (token === 'unavailable') return t('Secure storage unavailable.')
  if (token === 'missing') return t('Paste a Figma personal access token with file content read access below.')
  if (!running) return t('Start a Flutter Run first.')
  return t('Enter a Figma frame URL to compare it with the running app.')
}
