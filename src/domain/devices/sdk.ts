export type SdkVersionInfo = { frameworkVersion: string | null; channel: string | null; dartSdkVersion: string | null; devToolsVersion: string | null; flutterRoot: string | null }

export function parseSdkVersion(stdout: unknown): SdkVersionInfo | null {
  const text = String(stdout ?? '')
  const at = text.indexOf('{')
  if (at < 0) return null
  try {
    const raw: unknown = JSON.parse(text.slice(at))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const record = raw as Record<string, unknown>
    const pick = (...keys: string[]) => keys.map((key) => record[key]).find((value): value is string => typeof value === 'string' && value.length > 0) ?? null
    return { frameworkVersion: pick('frameworkVersion', 'flutterVersion'), channel: pick('channel'), dartSdkVersion: pick('dartSdkVersion'), devToolsVersion: pick('devToolsVersion'), flutterRoot: pick('flutterRoot') }
  } catch { return null }
}
