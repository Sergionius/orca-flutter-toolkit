export type DevToolsPage = { id: string; title: string; icon: string }

export const DEVTOOLS_PAGES: DevToolsPage[] = [
  { id: 'inspector', title: 'Flutter Inspector', icon: 'search' },
  { id: 'performance', title: 'Performance', icon: 'activity' },
  { id: 'cpu-profiler', title: 'CPU Profiler', icon: 'gauge' },
  { id: 'memory', title: 'Memory', icon: 'database' },
  { id: 'network', title: 'Network', icon: 'globe' },
  { id: 'logging', title: 'Logging', icon: 'file-text' },
  { id: 'app-size', title: 'App Size', icon: 'package' },
  { id: 'deep-links', title: 'Deep Links', icon: 'link' },
  { id: 'dtd', title: 'DTD Tools', icon: 'settings' }
]

export const STATIC_DEVTOOLS_PAGES = ['deep-links'] as const

export function pageTitle(page: string): string {
  const known = DEVTOOLS_PAGES.find((item) => item.id === page)
  return `Flutter DevTools: ${known ? known.title.replace(/^Flutter /, '') : page.replace(/_ext$/, '')}`
}
