import { parseAnalyze, displayPath, type AnalyzeProblem } from '../../domain/projects/analysis.ts'
import type { ProjectPorts } from './ports.ts'

export function createProjectAnalysis(ports: Pick<ProjectPorts, 'workspace' | 'run'> & { analyze: (dart: string, cwd: string) => Promise<string> }) {
  return {
    async analyze(): Promise<{ problems: Array<AnalyzeProblem & { display: string }> }> {
      const ws = await ports.workspace()
      if (!ws.path) throw new Error('This needs a local workspace')
      const stdout = await ports.analyze(ws.dart, ws.path)
      return { problems: parseAnalyze(stdout).map((problem) => ({ ...problem, display: displayPath(ws.path as string, problem.file) })) }
    }
  }
}
