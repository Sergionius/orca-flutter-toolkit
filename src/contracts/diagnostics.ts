// New Flutter errors of one Run, for the panel banner and agent feedback.
export type DiagnosticSummary = {
  firstId: number
  kind: string
  message: string
  count: number
}

export type DiagnosticsFeedback = {
  agentLabel: string
  count: number
  at: number
}

export type DiagnosticsSnapshot = {
  historyId: string
  /** `refresh` counts from the last confirmed refresh of this Run; `run` from the Run start. */
  since: 'refresh' | 'run'
  boundaryId: number | null
  observed: number
  count: number
  items: DiagnosticSummary[]
  feedback: DiagnosticsFeedback | null
}
