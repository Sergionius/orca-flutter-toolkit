#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { AgentRefreshRequest } from '../src/contracts/agent.ts'
import { projectRoot } from '../src/adapters/agent/server.ts'
import { refreshMode } from '../src/adapters/agent/refresh.ts'
import { requestAgent } from '../src/adapters/agent/client.ts'
import { formatObservation } from '../src/adapters/agent/format.ts'
import { formatRecord, followLogs, parseLogsArguments, readAllLogs } from '../src/adapters/agent/logs.ts'

const CLI_VERSION = '1.11.0'
const input = process.argv.slice(2)
const usage = `Usage: flutter-toolkit <status|logs|reload|restart|refresh|verify|errors|screenshot|network> [files...] [--project <directory>] [--json]

Logs diagnostics:
  flutter-toolkit logs [--tail N] [--level info|warning|error] [--since 5m]
  flutter-toolkit logs --follow [--json]
  flutter-toolkit logs --project /path/to/package --tail 200 --json

Run observation (Debug Run started from Orca):
  flutter-toolkit verify                 # after a refresh: observed | errors | no_data | waiting, with the new errors
  flutter-toolkit errors                 # new errors since the last confirmed refresh, or since the Run started
  flutter-toolkit screenshot             # prints the path of a PNG of the device; the file lives until the Run ends
  flutter-toolkit network                # anonymized HTTP metadata the app exchanged since the previous call

Run from the package or a subdirectory. refresh chooses a mode from changed files.`

type CliResult = { ok: boolean; code?: string; error?: string; [key: string]: unknown }

const writeLine = async (line: string, error = false): Promise<boolean> => {
  const stream = error ? process.stderr : process.stdout
  if (stream.destroyed || stream.writableEnded) return false
  return new Promise((resolve) => {
    const done = (value: boolean) => { stream.off('drain', onDrain); stream.off('error', onError); resolve(value) }
    const onDrain = () => done(true)
    const onError = () => done(false)
    stream.once('error', onError)
    try {
      if (stream.write(line + '\n')) done(true)
      else stream.once('drain', onDrain)
    } catch { done(false) }
  })
}

async function runLogs(values: string[], cwd: string): Promise<CliResult> {
  if (values.includes('--help') || values.includes('-h')) return { ok: true, message: usage }
  let parsed
  try {
    parsed = parseLogsArguments(values, cwd)
  } catch (error) {
    return { ok: false, code: 'usage', error: error instanceof Error ? error.message : String(error) }
  }
  const project = projectRoot(parsed.project)
  const options = { ...parsed, project, since: parsed.since == null ? undefined : Date.now() - parsed.since * 1000 }
  if (options.follow) {
    const controller = new AbortController()
    const interrupt = () => controller.abort()
    process.once('SIGINT', interrupt)
    const result = await followLogs(options, async (event) => {
      if (options.json) return writeLine(JSON.stringify(event))
      if (event.type === 'data') return writeLine(formatRecord(event.record))
      if (event.type === 'skip') return writeLine(`Warning: log history skipped ids ${event.fromId}-${event.toId}.`, true)
      return writeLine(`Flutter log observation ended: ${event.reason}`, true)
    }, controller.signal)
    process.off('SIGINT', interrupt)
    return { ok: true, reason: result.reason }
  }
  const hasExtendedOptions = values.some((value) => value !== '--json')
  if (!hasExtendedOptions) {
    const legacy = await requestAgent(project, 'logs') as CliResult
    if (parsed.json) {
      await writeLine(JSON.stringify(legacy))
      return { ok: true, printed: true }
    }
    if (!legacy.ok) return legacy
    if (Array.isArray(legacy.logs)) await writeLine(legacy.logs.join('\n'))
    return { ok: true }
  }
  const response = await readAllLogs(options)
  const result = { ...response, logs: response.records.map((record) => record.message) }
  if (options.json) {
    await writeLine(JSON.stringify({ ok: true, ...result }))
    return { ok: true, printed: true }
  }
  for (const record of response.records) {
    if (!await writeLine(formatRecord(record))) return { ok: true, reason: 'output closed' }
  }
  return { ok: true }
}

async function main(): Promise<CliResult> {
  if (input.includes('--version') || input.includes('-v')) return { ok: true, message: `flutter-toolkit ${CLI_VERSION}` }
  if (!input.length || input.includes('--help') || input.includes('-h')) return { ok: true, message: usage }
  const values = [...input]
  const action = values.shift()!
  if (action === 'logs') return runLogs(values, process.cwd())

  const json = values.includes('--json')
  if (json) values.splice(values.indexOf('--json'), 1)
  const index = values.indexOf('--project')
  const dir = index < 0 ? process.cwd() : values.splice(index, 2)[1]
  if (!dir || !['status', 'reload', 'restart', 'refresh', 'verify', 'screenshot', 'errors', 'network'].includes(action) || (action === 'refresh') !== !!values.length || (['verify', 'screenshot', 'errors', 'network'].includes(action) && values.length > 0)) {
    return { ok: false, code: 'usage', error: usage }
  }
  const root = projectRoot(dir)
  const absoluteFiles = values.map((file) => resolve(dir, file))
  const mode = action === 'refresh' ? refreshMode(root, absoluteFiles) : action
  if (action === 'refresh' && !mode) return { ok: true, skipped: true, message: 'No app changes.' }
  if (action === 'refresh') return requestAgent(root, refreshRequest(root, mode!, absoluteFiles)) as Promise<CliResult>
  return requestAgent(root, mode) as Promise<CliResult>
}

function refreshRequest(root: string, mode: 'reload' | 'restart', files: string[]): AgentRefreshRequest {
  const entries = files.map((absolute) => {
    const path = relative(root, absolute).split('\\').join('/')
    let hash = 'deleted'
    try { hash = createHash('sha256').update(readFileSync(absolute)).digest('hex') } catch { /* deleted between classification and request */ }
    return { path, hash }
  }).sort((a, b) => a.path.localeCompare(b.path))
  return { version: 1, operation: 'refresh', mode, paths: entries.map((entry) => entry.path), fileVersion: entries.map((entry) => `${entry.path}:${entry.hash}`).join('|') }
}

const result = await main().catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
const jsonOutput = input.includes('--json')
if (input[0] !== 'logs' && jsonOutput) await writeLine(JSON.stringify(result))
else if (result.ok && result.message) await writeLine(String(result.message))
else if (!result.ok && result.error) await writeLine(result.error, true)
else if (result.ok && result.logs && input[0] !== 'logs') await writeLine((result.logs as string[]).join('\n'))
else if (result.ok && ['verify', 'errors', 'screenshot', 'network'].includes(input[0])) {
  const observation = formatObservation(input[0], result)
  if (observation) await writeLine(observation)
}
else if (result.ok && input[0] !== 'logs' && !result.skipped) await writeLine([result.state, result.mode, result.device, result.progress, result.error].filter(Boolean).join(' · '))
if (!result.ok) process.exitCode = result.code === 'usage' ? 2 : result.code === 'no_session' ? 3 : result.code === 'feature_disabled' || result.code === 'unsupported' ? 4 : 6
