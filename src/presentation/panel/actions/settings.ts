import { host, set } from 'orca'
import { resolveLanguage } from '../../../i18n.ts'
import { reportError } from '../shared/feedback.ts'
import { language, sdkPathDraft, settings } from '../state/settings.ts'

export async function loadPanelSettings(locale: string): Promise<void> {
  try {
    const { settings: values } = await host.call('settings.get', {}) as { settings: Record<string, unknown> }
    set(settings, values); set(sdkPathDraft, typeof values.flutterSdkPath === 'string' ? values.flutterSdkPath : '')
    set(language, resolveLanguage(locale, values.panelLanguage))
  } catch (error) {
    set(settings, {}); set(language, resolveLanguage(locale, null)); reportError(error)
  }
}
