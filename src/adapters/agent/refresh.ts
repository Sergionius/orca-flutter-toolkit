import { relative, resolve, sep } from 'node:path'
import { classifyRefreshPath, classifyRefreshPaths, type RefreshCategory } from '../../domain/run/refresh-policy.ts'

export type { RefreshCategory } from '../../domain/run/refresh-policy.ts'

export function refreshMode(root: string, files: string[]): 'reload' | 'restart' | null {
  const paths = files.map((file) => {
    const path = relative(root, resolve(root, file)).split(sep).join('/')
    if (path === '..' || path.startsWith('../')) throw new Error('Changed file is outside the Flutter project.')
    return path
  })
  const category = classifyRefreshPaths(paths)
  return category === 'reload' || category === 'restart' ? category : null
}

export { classifyRefreshPath, classifyRefreshPaths }
