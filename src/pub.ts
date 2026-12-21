// @ts-nocheck
// Dependencies as `flutter pub outdated --json` reports them, and the pub commands the panel offers.
// Pure: the session runs the commands.

const NAME = /^[a-z_][a-z0-9_]{0,63}$/

const version = (entry) => (typeof entry?.version === 'string' ? entry.version : null)

/** Direct and dev dependencies with what they can move to; transitive ones are left out. */
export function parseOutdated(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('pub outdated did not return JSON. Run pub get first.')
  }
  const packages = (Array.isArray(data.packages) ? data.packages : [])
    .filter((p) => p && typeof p.package === 'string' && !['transitive', 'transitive dependencies'].includes(p.kind))
    .map((p) => {
      const current = version(p.current), upgradable = version(p.upgradable), resolvable = version(p.resolvable) ?? version(p.upgradable), latest = version(p.latest)
      return {
        name: p.package, dev: p.kind === 'dev' || p.kind === 'direct dev', current, upgradable, latest,
        kind: p.kind,
        update: updateOf(current, upgradable, resolvable, latest),
        discontinued: p.isDiscontinued === true, replacedBy: typeof p.replacedBy === 'string' ? p.replacedBy : null,
        retracted: p.isCurrentRetracted === true, advisory: p.isCurrentAffectedByAdvisory === true,
        newest: latest && current && latest !== current ? latest : null
      }
    })
  const order = { compatible: 0, major: 1, unlockable: 2, blocked: 3, none: 4 }
  return packages.sort((a, b) => order[a.update] - order[b.update] || (a.dev - b.dev) || a.name.localeCompare(b.name))
}

// none: current; compatible: `pub upgrade` reaches the latest; major: only `--major-versions` does;
// unlockable: not in the lockfile yet; blocked: a newer version exists but not even the major upgrade reaches it.
// `resolvable` is what pub could resolve with the constraints relaxed, which is what `--major-versions` does.
const updateOf = (current, upgradable, resolvable, latest) => {
  if (!current) return latest ? 'unlockable' : 'none'
  if (!latest || latest === current) return 'none'
  if (upgradable && upgradable !== current) return latest === upgradable ? 'compatible' : 'major'
  if (resolvable && resolvable !== current) return 'major'
  return 'blocked'
}

/** Validated arguments for one pub command, or an error naming the problem. */
export function pubPlan(action, input) {
  const names = (Array.isArray(input?.names) ? input.names : typeof input?.name === 'string' ? [input.name] : [])
    .map((name) => String(name).trim())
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

export const pubLinks = (name) => ({ page: `https://pub.dev/packages/${name}`, changelog: `https://pub.dev/packages/${name}/changelog` })
