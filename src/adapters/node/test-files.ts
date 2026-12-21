import { readdirSync, readFileSync, rmSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { parseCoverage } from '../../domain/testing/coverage.ts'
import type { CoverageSnapshot } from '../../contracts/testing.ts'
const skipDirs = new Set(['.dart_tool', 'build', '.symlinks', 'node_modules'])
export function findTestFiles(root: string): string[] {
  const found: string[] = []
  const visit = (dir: string, depth: number): void => {
    let entries: Dirent[]
    try { entries = readdirSync(root ? join(root, dir) : dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || skipDirs.has(entry.name) || entry.isSymbolicLink()) continue
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) { if (depth < 6) visit(rel, depth + 1) }
      else if (entry.name.endsWith('_test.dart')) found.push(rel)
    }
  }
  for (const dir of ['test', 'integration_test']) visit(dir, 0)
  return found.sort((a, b) => Number(a.startsWith('integration_test/')) - Number(b.startsWith('integration_test/')) || a.localeCompare(b))
}
export function clearCoverage(root: string, relative: string): void { try { rmSync(join(root, relative), { force: true }) } catch {} }
export function readCoverage(root: string, relative: string): CoverageSnapshot | null { try { return parseCoverage(readFileSync(join(root, relative), 'utf8')) } catch { return null } }
