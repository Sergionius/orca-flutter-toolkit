function splitMachineLine(line: string): string[] {
  const cells = ['']
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) cells[cells.length - 1] += line[++i]
    else if (line[i] === '|') cells.push('')
    else cells[cells.length - 1] += line[i]
  }
  return cells
}

export type AnalyzeProblem = {
  severity: 'error' | 'warning' | 'info'
  code: string
  file: string
  line: number
  column: number
  message: string
}

export function parseAnalyze(stdout: string, limit = 200): AnalyzeProblem[] {
  const problems: AnalyzeProblem[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const cells = splitMachineLine(line)
    if (cells.length < 8 || !/^(ERROR|WARNING|INFO)$/.test(cells[0])) continue
    problems.push({
      severity: cells[0].toLowerCase() as AnalyzeProblem['severity'],
      code: cells[2], file: cells[3], line: Number(cells[4]), column: Number(cells[5]), message: cells.slice(7).join('|')
    })
    if (problems.length >= limit) break
  }
  return problems
}

export function displayPath(root: string, file: string): string {
  const rel = relativePath(resolvePath(root), resolvePath(file))
  return rel.replaceAll('\\\\', '/')
}

export function isInside(root: string, file: string): boolean {
  const rootPath = resolvePath(root)
  const filePath = resolvePath(file)
  const rel = relativePath(rootPath, filePath)
  return rel !== '' && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolutePath(rel)
}

export function resolvePath(path: string): string {
  const parts = path.replaceAll('\\', '/').split('/')
  const result: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') result.pop()
    else result.push(part)
  }
  return `${path.startsWith('/') ? '/' : ''}${result.join('/')}`
}
export function relativePath(root: string, file: string): string {
  if (root === file) return ''
  const prefix = root.endsWith('/') ? root : `${root}/`
  if (file.startsWith(prefix)) return file.slice(prefix.length)
  return file.startsWith('/') ? `../${file}` : `../${file}`
}
export function isAbsolutePath(path: string): boolean { return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) }
export function joinPath(...parts: string[]): string { return parts.join('/').replaceAll(/\\+/g, '/').replaceAll(/\/+/g, '/') }
