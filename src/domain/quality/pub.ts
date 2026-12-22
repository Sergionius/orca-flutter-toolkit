const NAME = /^[a-z_][a-z0-9_]{0,63}$/

type OutdatedEntry = Record<string, unknown>
const version = (entry: OutdatedEntry | undefined): string | null =>
  typeof entry?.version === 'string' ? entry.version : null

export type OutdatedUpdate = 'compatible' | 'major' | 'unlockable' | 'blocked' | 'none'
export type OutdatedPackage = {
  name: string
  dev: boolean
  current: string | null
  upgradable: string | null
  latest: string | null
  kind: unknown
  update: OutdatedUpdate
  discontinued: boolean
  replacedBy: string | null
  retracted: boolean
  advisory: boolean
  newest: string | null
}

const updateOf = (current: string | null, upgradable: string | null, resolvable: string | null, latest: string | null): OutdatedUpdate => {
  if (!current) return latest ? 'unlockable' : 'none'
  if (!latest || latest === current) return 'none'
  if (upgradable && upgradable !== current) return latest === upgradable ? 'compatible' : 'major'
  if (resolvable && resolvable !== current) return 'major'
  return 'blocked'
}

export function parseOutdated(text: string): OutdatedPackage[] {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('pub outdated did not return JSON. Run pub get first.') }
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>).packages : null
  const packages = (Array.isArray(raw) ? raw : []).filter((p): p is OutdatedEntry => {
    const kind = p && typeof p === 'object' ? (p as OutdatedEntry).kind : undefined
    return Boolean(p) && typeof (p as OutdatedEntry).package === 'string' && !['transitive', 'transitive dependencies'].includes(String(kind))
  }).map((p): OutdatedPackage => {
    const current = version(p.current as OutdatedEntry | undefined)
    const upgradable = version(p.upgradable as OutdatedEntry | undefined)
    const resolvable = version(p.resolvable as OutdatedEntry | undefined) ?? upgradable
    const latest = version(p.latest as OutdatedEntry | undefined)
    return { name: p.package as string, dev: p.kind === 'dev' || p.kind === 'direct dev', current, upgradable, latest, kind: p.kind,
      update: updateOf(current, upgradable, resolvable, latest), discontinued: p.isDiscontinued === true,
      replacedBy: typeof p.replacedBy === 'string' ? p.replacedBy : null, retracted: p.isCurrentRetracted === true,
      advisory: p.isCurrentAffectedByAdvisory === true, newest: latest && current && latest !== current ? latest : null }
  })
  const order: Record<OutdatedUpdate, number> = { compatible: 0, major: 1, unlockable: 2, blocked: 3, none: 4 }
  return packages.sort((a, b) => order[a.update] - order[b.update] || Number(a.dev) - Number(b.dev) || a.name.localeCompare(b.name))
}

export type PubPlan = { tool: string; title: string; args: string; enter: boolean }
export type PubInput = { names?: unknown; name?: unknown; dev?: unknown }
export function pubPlan(action: string, input: PubInput | null | undefined): PubPlan {
  const names = (Array.isArray(input?.names) ? input.names : typeof input?.name === 'string' ? [input.name] : []).map((name) => String(name).trim())
  if (!names.length || names.length > 20) throw new Error('Name one or more packages.')
  for (const name of names) if (!NAME.test(name)) throw new Error(`Invalid package name: ${name}`)
  switch (action) {
    case 'add': return { tool: 'flutter', title: 'Flutter: Add Package', args: `pub add ${input?.dev ? '--dev ' : ''}${names.join(' ')}`, enter: true }
    case 'remove': return { tool: 'flutter', title: 'Flutter: Remove Package', args: `pub remove ${names.join(' ')}`, enter: true }
    case 'upgrade': return { tool: 'flutter', title: 'Flutter: Upgrade Packages', args: `pub upgrade ${names.join(' ')}`, enter: true }
    case 'major': return { tool: 'flutter', title: 'Flutter: Upgrade Packages (major)', args: `pub upgrade --major-versions ${names.join(' ')}`, enter: true }
    default: throw new Error(`Unknown pub action: ${action}`)
  }
}
export const pubLinks = (name: string): { page: string; changelog: string } => ({ page: `https://pub.dev/packages/${name}`, changelog: `https://pub.dev/packages/${name}/changelog` })
