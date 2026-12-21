import { validDeviceId } from './devices.ts'

export type Emulator = { id: string; name: string; platform: string; platformType: string }

export function parseEmulators(stdout: string): Emulator[] {
  const rows: Emulator[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const cells = line.split('•').map((cell) => cell.trim())
    if (cells.length === 4 && cells[0] !== 'Id' && validDeviceId(cells[0])) {
      rows.push({ id: cells[0], name: cells[1], platform: cells[3], platformType: cells[3] })
    }
  }
  return rows
}

export const validEmulatorId = validDeviceId
