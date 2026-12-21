// @ts-nocheck
// Unit tests exercise command planning without requiring Flutter on the CI runner.
// Each node:test file runs in its own process; its fake PATH must not leak to another file.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export function installTestSdk() {
  const bin = mkdtempSync(join(tmpdir(), 'flutter-test-path-'))
  for (const tool of ['flutter', 'dart']) {
    writeFileSync(join(bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`
  process.once('exit', () => rmSync(bin, { recursive: true, force: true }))
}
