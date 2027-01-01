export type Rect = { left: number; top: number; width: number; height: number }
export function verifiedRect(value: unknown, viewport?: Rect): Rect | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const nums = ['left', 'top', 'width', 'height'].map((key) => v[key])
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null
  const rect = { left: nums[0] as number, top: nums[1] as number, width: nums[2] as number, height: nums[3] as number }
  if (rect.width < 0 || rect.height < 0 || (viewport && (rect.left + rect.width < viewport.left || rect.top + rect.height < viewport.top))) return null
  return rect
}
