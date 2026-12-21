import { Button, Stack, Text } from 'orca'
import { read } from 'orca'
import { localizations } from '../state/packages.ts'
import type { PackageActions } from '../actions/packages.ts'
export function LocalizationsView({ t, actions }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; actions: PackageActions }) {
  const audit = read(localizations)
  return <Stack gap="none"><Button onPress={() => void actions.loadLocalizations()}>{t('Audit ARB files')}</Button>{audit?.notice ? <Text muted>{audit.notice}</Text> : null}{audit?.template ? <Text muted>{audit.template}</Text> : null}{audit?.locales.map((item) => <Stack key={item.file} gap="none"><Text size="xs">{item.locale}: {item.error ?? `${item.total - item.missing.length}/${item.total}`}</Text>{item.missing.length ? <Text tone="warning" size="xs">{t('Missing keys')}: {item.missing.join(', ')}</Text> : null}</Stack>)}</Stack>
}
