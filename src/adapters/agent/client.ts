import { createHash } from 'node:crypto'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

function endpoint(root: string, home: string): string {
  const dir = join(home, '.flutter-toolkit')
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== (process.getuid?.() ?? -1) || (stat.mode & 0o077)) throw new Error('The ~/.flutter-toolkit directory must be private (mode 0700) and owned by you.')
  const path = join(dir, `${createHash('sha256').update(realpathSync(root)).digest('hex').slice(0, 32)}.sock`)
  if (Buffer.byteLength(path) > 102) throw new Error('Home directory path too long for Flutter Toolkit socket.')
  return path
}

export async function requestAgent(root: string, action: string, home: string = homedir()): Promise<unknown> {
  try {
    const path = endpoint(root, home)
    return await new Promise<unknown>((resolve, reject) => {
      const socket = createConnection(path, () => socket.write(`${action}\n`))
      socket.setTimeout(98000, () => socket.destroy(new Error('Flutter Toolkit timed out.')))
      let text = ''
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => { text += chunk })
      socket.on('error', reject)
      socket.on('end', () => {
        try { resolve(JSON.parse(text)) } catch { reject(new Error('Incomplete Flutter Toolkit response.')) }
      })
    })
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (['ENOENT', 'ECONNREFUSED'].includes(err.code ?? '')) return { ok: false, code: 'no_session', error: 'No managed Flutter session for this package. Press Run in Orca first.' }
    throw error
  }
}
