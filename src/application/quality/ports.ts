import type { ArbAudit } from '../../domain/quality/localizations.ts'
import type { OutdatedPackage, PubInput, PubPlan } from '../../domain/quality/pub.ts'
import type { SigningResult } from '../../domain/quality/signing.ts'

export type QualityWorkspace = { id: string; path: string | null; workspaceRoot?: string | null; flutter: string }
export type QualityPorts = {
  workspace: () => Promise<QualityWorkspace>
  packageName: () => string | null
  runFlutter: (workspace: QualityWorkspace, args: string[]) => Promise<string>
  terminal: (plan: PubPlan, workspace: QualityWorkspace) => Promise<string>
  localizations: (path: string) => ArbAudit
  releaseChecks: (path: string, target: string) => SigningResult[]
}
export type QualityPackages = { workspaceId: string; packages: OutdatedPackage[] }
export type QualityLocalizations = ArbAudit & { workspaceId: string; packageName: string }
export type QualityReleaseChecks = { workspaceId: string; target: string; checks: SigningResult[] }
export type { PubInput }
