import type { TestSnapshot } from '../../contracts/testing.ts'
import { testPlan, type TestPlanOptions } from '../../domain/testing/plan.ts'
import type { ActiveTestRun, TestExecutionPort, TestFilePort, TestRequest, TestingWorkspacePort } from './ports.ts'
export type TestingService = {
  tests(): Promise<{ workspaceId: string; files: string[]; run: TestSnapshot | null }>
  start(input: TestRequest): Promise<TestSnapshot>
  cancel(workspaceId: string | undefined): TestSnapshot
  snapshot(workspaceId: string | null): TestSnapshot | null
  dispose(): void
}
export function createTestingService(deps: { workspace: TestingWorkspacePort; files: TestFilePort; plan?: { create: typeof testPlan }; execute: TestExecutionPort; sdk: (workspace: { path: string; mode: string; sdkPath: string }) => TestPlanOptions['sdk']; onChange: () => void }): TestingService {
  const active = new Map<string, ActiveTestRun>()
  const current = (id: string) => active.get(id)
  async function tests() { const ws = await deps.workspace.current(); return { workspaceId: ws.id, files: ws.path ? deps.files.find(ws.path) : [], run: current(ws.id)?.snapshot() ?? null } }
  async function start(input: TestRequest) {
    const ws = await deps.workspace.current(), packageName = deps.workspace.packageName(ws.id), run = current(ws.id)
    if (!ws.path || !packageName || ws.id !== input.workspaceId || packageName !== input.packageName) throw new Error('Project changed. Refresh and try again.')
    if (run?.state === 'running' || run?.state === 'cancelling') throw new Error('Tests are already running in this workspace.')
    const scope = (input.scope ?? {}) as TestPlanOptions
    const plan = (deps.plan ?? { create: testPlan }).create({ ...scope, coverage: input.coverage === true, device: input.device ?? null, sdk: deps.sdk(ws as { path: string; mode: string; sdkPath: string }) })
    const next = deps.execute.start(plan, { root: ws.path, notify: () => { if (active.get(ws.id) === next) deps.onChange() } })
    active.set(ws.id, next); next.start(); return next.snapshot()
  }
  function cancel(workspaceId: string | undefined) {
    if (!workspaceId || deps.workspace.currentWorkspaceId() !== workspaceId || current(workspaceId)?.state !== 'running') {
      throw new Error('No tests are running in this workspace.')
    }
    const run = current(workspaceId)!
    run.cancel()
    return run.snapshot()
  }
  return { tests, start, cancel, snapshot: (id) => id ? current(id)?.snapshot() ?? null : null, dispose: () => { for (const run of active.values()) run.cancel() } }
}
