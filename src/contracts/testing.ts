export type TestNode = {
  key: string
  kind: 'file' | 'group' | 'test'
  name: string | null
  fullName?: string
  file: string | null
  line?: unknown
  state?: string
  duration?: number | null
  error?: string | null
  stack?: string | null
  prints?: { kind: string; text: string }[]
  skip?: boolean | string
  children?: TestNode[]
}

export type TestSummary = { total: number; passed: number; failed: number; skipped: number; running: number; time: number | null }
export type CoverageFile = { path: string; lines: number; hit: number; percent: number | null }
export type CoverageSnapshot = { files: CoverageFile[]; lines: number; hit: number; percent: number | null }
export type TestRunState = 'running' | 'passed' | 'failed' | 'cancelled' | 'cancelling'
export type TestSnapshot = {
  state: TestRunState
  files: TestNode[]
  summary: TestSummary
  coverage: CoverageSnapshot | null
  logs: string[]
  scope: { name: string | null; files: string[] | null; coverage: boolean; device: string | null; failed: number }
  failed: string[]
}
