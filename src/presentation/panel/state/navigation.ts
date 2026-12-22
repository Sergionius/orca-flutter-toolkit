import { atom } from 'orca'

export const tab = atom('run')

export const emulatorsOpen = atom('panel.emulators-open', false, { persist: 'workspace' })
export const devToolsOpen = atom('panel.devtools-open', false, { persist: 'workspace' })
export const toolsOpen = atom('panel.tools-open', false, { persist: 'workspace' })
export type PanelTab = 'run' | 'build' | 'tests' | 'logs'
