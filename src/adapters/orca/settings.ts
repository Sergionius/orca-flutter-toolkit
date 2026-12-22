import type { OrcaAPI } from '../../orca-ambient.ts'

export function createSdkSettingsAdapter(orca: OrcaAPI) {
  return {
    async sdkMode() {
      const value = await orca.settings.get('sdkMode')
      return typeof value === 'string' ? value : null
    },
    async sdkPath() {
      return String(await orca.settings.get('flutterSdkPath') ?? '')
    }
  }
}
