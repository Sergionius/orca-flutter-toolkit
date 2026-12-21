const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export type TestPlanOptions = { files?: string[] | null; name?: string | null; failed?: string[] | null; coverage?: boolean; device?: string | null; sdk?: string | { file: string; prefix: string[] } }
export type TestScope = { name: string | null; files: string[] | null; failed: string[] | null; coverage: boolean; device: string | null }
export type TestPlan = { file: string; argv: string[]; coverage: string | null; scope: TestScope }
export function testPlan({ files = null, name = null, failed = null, coverage = false, device = null, sdk = 'flutter' }: TestPlanOptions = {}): TestPlan {
  if (files && (!Array.isArray(files) || files.some((f) => typeof f !== 'string' || f.startsWith('/') || f.split('/').includes('..')))) throw new Error('Invalid test file list')
  if (device && !files?.some((f) => f.startsWith('integration_test/'))) throw new Error('A device is only used for integration_test files')
  if (name && (typeof name !== 'string' || /[\r\n\0]/.test(name))) throw new Error('Invalid test name')
  const coveragePath = '.dart_tool/flutter_toolkit/coverage.lcov'
  const { file, prefix } = typeof sdk === 'string' ? { file: sdk === 'fvm flutter' ? 'fvm' : sdk, prefix: sdk === 'fvm flutter' ? ['flutter'] : [] } : sdk
  const argv = [...prefix, 'test', '--machine']
  if (coverage) argv.push('--coverage', `--coverage-path=${coveragePath}`)
  if (failed?.length) argv.push('--name', failed.map(escapeRegex).join('|'))
  else if (name) argv.push('--plain-name', name)
  if (files?.length) argv.push(...files)
  if (device) argv.push('-d', device)
  return { file, argv, coverage: coverage ? coveragePath : null, scope: { name, files: files ? [...files] : null, failed: failed ? [...failed] : null, coverage, device: device ?? null } }
}
