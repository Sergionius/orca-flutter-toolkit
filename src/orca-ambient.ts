// Ambient types for the Orca worker API used by `main.ts` and worker modules.
// This is a regular module (has imports/exports) so other files can import
// types from it with an explicit `.ts` extension. Host-provided `orca`,
// `orca/worker` and `orca/testing` module declarations come from .orca/types
// via tsconfig `typeRoots`/`types`.
import type { OrcaWorkerApi } from 'orca/worker'

export type OrcaAPI = OrcaWorkerApi
export type OrcaHost = OrcaWorkerApi['host']
export type Activate = (orca: OrcaAPI) => void | Promise<void>
