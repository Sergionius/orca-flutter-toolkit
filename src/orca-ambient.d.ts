// Script-style ambient declarations (no import/export!). Declares the host
// `orca` and `orca/testing` modules as ambient so that `panel.tsx`,
// `panel.test.ts` and `panel.check.ts` can import from them without TS2664
// ("module 'orca' cannot be found" augmentation error). The actual type
// definitions come from .orca/types via tsconfig `typeRoots`/`types`; this
// file only anchors the module declarations as ambient.
// @ts-nocheck — checked by the Orca host, not by `tsc --noEmit`.
