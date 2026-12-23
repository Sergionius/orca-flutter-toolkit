import type { CliInstallation, CliInstallationPort, CliSetup } from './ports.ts'

export function createCliSetup(installation: CliInstallationPort): CliSetup {
  return {
    status: () => installation.inspect(),
    install: async (): Promise<CliInstallation> => installation.install(),
    remove: async (): Promise<CliInstallation> => installation.remove()
  }
}
