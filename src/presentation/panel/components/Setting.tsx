import { Stack, Text, type OrcaNode } from 'orca'

export function Setting({ t, description, children }: { t: (text: string) => string; description: string; children?: OrcaNode }) {
  return <Stack gap="none">{children}<Text muted size="xs">{t(description)}</Text></Stack>
}
