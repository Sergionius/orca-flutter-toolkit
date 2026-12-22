import type { TestSnapshot } from '../../contracts/testing.ts'
import type { TestPlan, TestPlanOptions } from '../../domain/testing/plan.ts'
export type TestingWorkspace = { id: string; path: string | null; mode: string; sdkPath: string }
export type TestRequest = { workspaceId?: string; packageName?: string; scope: unknown; coverage?: boolean; device?: string | null }
export type ActiveTestRun = { readonly state: string; snapshot(): TestSnapshot; start(): void; cancel(): void; readonly finished: Promise<TestSnapshot> }
export type TestingWorkspacePort = { current(): Promise<TestingWorkspace>; currentWorkspaceId(): string | null; packageName(workspaceId: string): string | null }
export type TestFilePort = { find(root: string): string[] }
export type TestPlanPort = { create(options: TestPlanOptions): TestPlan }
export type TestExecutionPort = { start(plan: TestPlan, input: { root: string; notify: () => void }): ActiveTestRun }
