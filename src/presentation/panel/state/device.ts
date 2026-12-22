import { atom, set } from 'orca'
export const gpsPreset = atom<string | null>(null)
export const avdImages = atom<{ id: string; label: string }[] | null>(null)
export const avdImage = atom('')
export const avdName = atom('')

export function resetDeviceState(): void {
  set(gpsPreset, null); set(avdImages, null); set(avdImage, ''); set(avdName, '')
}
