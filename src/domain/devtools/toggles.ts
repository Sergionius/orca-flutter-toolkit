export type ToggleSpec = {
  method: string
  key: string
  first: boolean | string | number
  second: boolean | string | number
}

export const TOGGLES: Record<string, ToggleSpec> = {
  inspectWidget: { method: 'ext.flutter.inspector.show', key: 'enabled', first: true, second: false },
  debugPaint: { method: 'ext.flutter.debugPaint', key: 'enabled', first: true, second: false },
  performanceOverlay: { method: 'ext.flutter.showPerformanceOverlay', key: 'enabled', first: true, second: false },
  overridePlatform: { method: 'ext.flutter.platformOverride', key: 'value', first: 'android', second: 'iOS' },
  toggleBrightness: { method: 'ext.flutter.brightnessOverride', key: 'value', first: 'Brightness.dark', second: 'Brightness.light' },
  repaintRainbow: { method: 'ext.flutter.repaintRainbow', key: 'enabled', first: true, second: false },
  slowAnimations: { method: 'ext.flutter.timeDilation', key: 'timeDilation', first: 1, second: 5 },
  debugBanner: { method: 'ext.flutter.debugAllowBanner', key: 'enabled', first: true, second: false },
  paintBaselines: { method: 'ext.flutter.debugPaintBaselinesEnabled', key: 'enabled', first: true, second: false }
}

export type ToggleValue = boolean | string | number

export function extractValue(raw: unknown): boolean | number | string | null | undefined {
  if (raw === 'true') return true
  if (raw === 'false') return false
  const number = Number(raw)
  return raw !== '' && raw !== null && raw !== undefined && !Number.isNaN(number) ? number : (raw as string | null | undefined)
}

export const nextValue = (spec: ToggleSpec, current: ToggleValue | null | undefined): ToggleValue =>
  current !== spec.first ? spec.first : spec.second
