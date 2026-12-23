import { relative, resolve, sep } from 'node:path'

export function refreshMode(root: string, files: string[]): 'reload' | 'restart' | null {
  let mode: 'reload' | 'restart' | null = null
  for (const file of files) {
    const path = relative(root, resolve(root, file)).split(sep).join('/')
    if (path === '..' || path.startsWith('../')) throw new Error('Changed file is outside the Flutter project.')
    if (/^(pubspec\.(yaml|lock)|assets\/|config\/|lib\/l10n\/.*\.arb$)/.test(path)) mode = 'restart'
    if (!/^lib\/.*\.dart$/.test(path)) continue
    if (/(^|\/)(main(?:_\w+)?|bootstrap|di|inject(?:ion)?|routes?|router|app_config|firebase_options|models?|generated|l10n)([./]|$)|(?:_model|\.g|\.freezed)\.dart$/i.test(path)) mode = 'restart'
    mode ??= 'reload'
  }
  return mode
}
