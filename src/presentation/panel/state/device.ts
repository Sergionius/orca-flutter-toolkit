import { atom } from 'orca'
export const gpsPreset = atom<string | null>(null)
export const avdImages = atom<{ id: string; label: string }[] | null>(null)
export const avdImage = atom('')
export const avdName = atom('')
