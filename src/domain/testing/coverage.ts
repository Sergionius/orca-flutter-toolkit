type CoverageFile = { path: string; lines: number; hit: number; percent: number | null }
type CoverageSnapshot = { files: CoverageFile[]; lines: number; hit: number; percent: number | null }
export function parseCoverage(text: unknown): CoverageSnapshot {
  const files: CoverageFile[] = []
  let current: CoverageSnapshot['files'][number] | null = null
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith('SF:')) { current = { path: line.slice(3), lines: 0, hit: 0, percent: null }; files.push(current) }
    else if (current && line.startsWith('LF:')) current.lines = Number(line.slice(3)) || 0
    else if (current && line.startsWith('LH:')) current.hit = Number(line.slice(3)) || 0
  }
  const lines = files.reduce((sum, file) => sum + file.lines, 0), hit = files.reduce((sum, file) => sum + file.hit, 0)
  return { files: files.map((file) => ({ ...file, percent: file.lines ? Math.round(file.hit / file.lines * 1000) / 10 : null })), lines, hit, percent: lines ? Math.round(hit / lines * 1000) / 10 : null }
}
