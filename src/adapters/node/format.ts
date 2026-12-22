import { spawn } from 'node:child_process'
import { dirname } from 'node:path'

export const directoryOf = dirname

export function formatDart(dart: string, text: string, cwd: string, timeoutMs = 1500): Promise<string | null> {
  return new Promise((done) => {
    const child = spawn(`${dart} format`, { shell: true, cwd, windowsHide: true })
    let out = ''
    const finish = (value: string | null) => { clearTimeout(timer); done(value) }
    const timer = setTimeout(() => { child.kill(); finish(null) }, timeoutMs)
    child.stdout.on('data', (chunk: string | Buffer) => (out += chunk))
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(code === 0 ? out : null))
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })
}
