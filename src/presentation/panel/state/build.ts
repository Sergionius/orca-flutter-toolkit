import { atom, set } from 'orca'
import type { BuildOption, BuildHistoryEntry } from '../../../contracts/build.ts'
import type { SigningCheck } from '../../../contracts/quality.ts'

export const buildKind = atom('apk:debug')
export const signing = atom<Record<string, { workspaceId: string | null; checks: SigningCheck[] }>>({})
export const buildOptions = atom<BuildOption[] | null>(null)
export const buildHistory = atom<BuildHistoryEntry[]>([])

export function resetBuildState(): void {
  set(buildKind, 'apk:debug')
  set(signing, {})
  set(buildOptions, null)
  set(buildHistory, [])
}

export const releaseTarget = (kind: string) => (kind.endsWith(':release') ? kind.split(':')[0] : '')
export const targetLabel = (target: string, t: (text: string) => string): string => {
  switch (target) {
    case 'aab': return t('Android App Bundle')
    case 'ipa': return t('iOS IPA')
    case 'ios': return t('iOS app')
    case 'linux': return t('Linux')
    case 'windows': return t('Windows')
    default: return target === 'macos' ? 'macOS' : target
  }
}
export const availableKinds = (targets: BuildOption[]) => targets.flatMap((option) => option.modes.map((mode) => `${option.target}:${mode}`))
export const buildKindLabel = (kind: string, t: (text: string) => string) => {
  const [target, mode] = kind.split(':')
  return `${targetLabel(target, t)} · ${t(mode.charAt(0).toUpperCase() + mode.slice(1))}`
}
