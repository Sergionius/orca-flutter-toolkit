import { Button, Callout, Collapsible, List, ListItem, Row, Select, Stack, Text } from 'orca'
import { read, set } from 'orca'
import { build, session } from '../state/session.ts'
import { activePackage, configuration, configs } from '../state/workspace.ts'
import { buildHistory, buildKind, buildKindLabel, buildOptions, releaseTarget, signing, availableKinds } from '../state/build.ts'
import type { BuildActions } from '../actions/build.ts'

export function BuildTab({ t, actions }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; actions: BuildActions }) {
  const job = read(build); const locked = actions.locked() || read(build)?.state === 'cancelling'
  const [target, buildMode] = read(buildKind).split(':')
  const kinds = availableKinds(read(buildOptions) ?? [{ target: 'apk', modes: ['debug', 'release'] }]); const history = read(buildHistory)
  return <Stack gap="sm">
    <Select label={t('Artifact')} disabled={locked || !read(buildOptions)} value={kinds.includes(read(buildKind)) ? read(buildKind) : kinds[0]} onChange={(v) => { set(buildKind, v); void actions.loadSigning(v) }} options={kinds.map((kind) => ({ value: kind, label: buildKindLabel(kind, t) }))} />
    <Text muted size="xs">{read(session) ? t('Stop the running app.') : t('Uses the selected configuration. Local only, no upload.')}</Text>
    {read(configs).find((c) => c.name === read(configuration))?.preCommand ? <Stack gap="none"><Text tone="warning" size="xs">{t('Before build: {command}', { command: read(configs).find((c) => c.name === read(configuration))?.preCommand })}</Text><Text muted size="xs">{t('Pre-launch tasks stop after 10 minutes.')}</Text></Stack> : null}
    {(read(signing)[releaseTarget(read(buildKind))]?.checks ?? []).map((check) => <Callout key={check.platform} tone={check.level === 'ok' ? 'success' : check.level === 'error' ? 'danger' : 'warning'} icon={check.level === 'ok' ? 'check' : 'warning'} title={check.platform === 'ios' ? t('iOS signing') : t('Android release signing')}><Stack gap="none">{check.messages.map((message) => <Text key={message} size="xs">{message}</Text>)}</Stack></Callout>)}
    {releaseTarget(read(buildKind)) ? <Text muted size="xs">{t('These checks warn before a store release; they do not prove that the artifact can be published.')}</Text> : null}
    <Row gap="xs"><Button icon="hammer" disabled={locked || !read(buildOptions)} onPress={() => void actions.startBuild()}>{t('Start build')}</Button>{['building', 'cancelling'].includes(job?.state ?? '') ? <Button variant="outline" disabled={job?.state === 'cancelling'} onPress={() => void actions.cancelBuild()}>{t('Cancel')}</Button> : null}</Row>
    {job?.directory ? <Text tone="success">{job.directory}</Text> : null}
    {job?.logs.length ? <Text size="xs" tone={job.state === 'failed' ? 'danger' : 'neutral'}>{job.logs.join('\n').slice(-6500)}</Text> : null}
    <Button size="sm" variant="outline" onPress={() => void actions.loadBuildOptions()}>{t('Refresh build history')}</Button>
    {history.length ? <Collapsible title={t('Recent builds')}><List label={t('Recent builds')}>{history.map((item) => <ListItem key={`${item.target}:${item.mode}:${item.packageName}`} icon={item.state === 'success' ? 'check' : item.state === 'failed' ? 'error' : 'info'} title={buildKindLabel(`${item.target}:${item.mode}`, t)} description={`${t(item.state)} · ${new Date(item.at).toLocaleString()} · ${item.configuration ?? t('Default')}${item.directory ? ` · ${item.directory}` : ''}`} onPress={() => { if (kinds.includes(`${item.target}:${item.mode}`)) { set(buildKind, `${item.target}:${item.mode}`); void actions.loadSigning(`${item.target}:${item.mode}`) } }} />)}</List>{history.filter((item) => item.directory && item.state === 'success').map((item) => <Button key={`${item.target}:${item.mode}:${item.packageName}`} size="sm" variant="outline" onPress={() => void actions.openBuildDirectory(item.target, item.mode)}>{t('Open build folder')}: {buildKindLabel(`${item.target}:${item.mode}`, t)}</Button>)}<Text muted size="xs">{t('Selecting a past build does not start it. Repeat uses the current configuration.')}</Text></Collapsible> : null}
  </Stack>
}
