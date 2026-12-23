export type RefreshCategory = 'reload' | 'restart' | 'rebuild' | 'ignore'

const nativeRoots = new Set(['android', 'ios', 'macos', 'linux', 'windows', 'web'])
const ignoredRoots = new Set(['.git', '.dart_tool', 'build', 'coverage', '.idea', '.gradle', 'node_modules', 'tmp', 'temp', '.cache'])

export function normalizeRefreshPath(path: string): string {
  if (/^(?:[A-Za-z]:[\\/]|[\\/])/.test(path)) throw new Error('Refresh paths must be relative to the Flutter package.')
  const normalized = path.replaceAll('\\', '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.some((part) => part === '..')) throw new Error('Changed file is outside the Flutter package.')
  return parts.filter((part) => part !== '.').join('/')
}

export function classifyRefreshPath(path: string): RefreshCategory {
  const normalized = normalizeRefreshPath(path)
  if (!normalized) return 'ignore'
  const parts = normalized.split('/')
  const root = parts[0]
  if (ignoredRoots.has(root) || root.startsWith('.')) return 'ignore'
  if (nativeRoots.has(root)) return 'rebuild'
  if (/^(README(?:\.[^/]*)?|CHANGELOG(?:\.[^/]*)?|LICENSE(?:\.[^/]*)?|docs(?:\/|$)|test(?:\/|$)|integration_test(?:\/|$))$/i.test(normalized)) return 'ignore'
  if (/^(pubspec\.yaml|pubspec\.lock)$/.test(normalized)) return 'restart'
  if (/^(assets|config|l10n|locales|i18n)\//i.test(normalized) || /(^|\/)l10n\//i.test(normalized)) return 'restart'
  if (/^lib\/.*\.dart$/i.test(normalized)) {
    if (/(^|\/)(main(?:_[^/]+)?|bootstrap|di|inject(?:ion)?|routes?|router|app_config|firebase_options|models?|generated|l10n)(?:\.|\/|$)/i.test(normalized) || /(?:_model|\.g|\.freezed)\.dart$/i.test(normalized)) return 'restart'
    return 'reload'
  }
  return 'ignore'
}

const priority: Record<RefreshCategory, number> = { ignore: 0, reload: 1, restart: 2, rebuild: 3 }

export function classifyRefreshPaths(paths: readonly string[]): RefreshCategory {
  let result: RefreshCategory = 'ignore'
  for (const path of paths) {
    const category = classifyRefreshPath(path)
    if (priority[category] > priority[result]) result = category
  }
  return result
}
