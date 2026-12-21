export type SelectedDevice = { id: string; name: string }

export type AvailableDevice = {
  id: string
  name: string
  platform: string
  platformType?: string | null
  emulatorId?: string | null
  isEmulator?: boolean
}

export type AvailableEmulator = {
  id: string
  name: string
  platform: string
  platformType?: string | null
}
