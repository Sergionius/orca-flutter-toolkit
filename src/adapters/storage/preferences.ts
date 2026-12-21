import type { OrcaAPI } from '../../orca-ambient.ts'
import type { PreferencesStore, PreferencesValue } from '../../application/session/ports.ts'

export function createPreferencesStore(orca: OrcaAPI): PreferencesStore {
  return {
    async load() {
      return await orca.storage.get('workspacePreferences') as Record<string, unknown> | null | undefined
    },
    async save(value: Record<string, PreferencesValue>) {
      await orca.storage.set('workspacePreferences', value)
    }
  }
}
