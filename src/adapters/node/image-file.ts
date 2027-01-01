import { open } from 'node:fs/promises'

export function pngSize(input: Uint8Array) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (bytes.length < 33 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR') throw new Error('Invalid PNG header.')
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) throw new Error('Unsupported PNG dimensions.')
  return { width, height }
}

export async function verifiedImageSize(path: string, maxBytes: number): Promise<number> {
  const handle = await open(path, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Screenshot is too large.')
    const header = Buffer.alloc(33)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    pngSize(header.subarray(0, bytesRead))
    return stat.size
  } finally { await handle.close() }
}
