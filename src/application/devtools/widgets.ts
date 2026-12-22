import type { WidgetTreeSnapshot } from '../../contracts/devtools.ts'
export type WidgetTreeService = { fetch: () => Promise<WidgetTreeSnapshot> }
export const createWidgetTreeService = (fetch: () => Promise<WidgetTreeSnapshot>): WidgetTreeService => ({ fetch })
