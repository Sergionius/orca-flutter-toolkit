import { Button, CodeView, Heading, IconButton, Input, Row, Select, Stack, Text, Textarea } from 'orca'
import { read, set } from 'orca'
import { editing } from './state.ts'
import type { ConfigurationActions } from '../actions/configuration.ts'

export type ConfigEditorProps = { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; onClose: () => void; openEditor?: (name: string | null, entry: import('../../../contracts/configuration.ts').LaunchConfiguration | null) => void; actions?: ConfigurationActions }
export function ConfigEditor({ t, onClose, actions, openEditor }: ConfigEditorProps) {
  const state = read(editing); if (!state) return null
  const change = (patch: Partial<typeof state>, invalidate = false) => {
    const current = read(editing)
    if (!current || current.id !== state.id) return
    set(editing, { ...current, ...patch, revision: current.revision + (invalidate ? 1 : 0), ...(invalidate ? { preview: null, pending: null } : {}) })
  }
  const field = (key: keyof typeof state.form) => (value: string) => change({ form: { ...state.form, [key]: value } }, true)
  const show = () => {
    const request = read(editing)
    if (!request || request.pending) return
    set(editing, { ...request, pending: 'preview', preview: null })
    void (async () => {
      const result = await actions?.preview(request)
      const current = read(editing)
      if (!current || current.id !== request.id || current.revision !== request.revision || current.pending !== 'preview') return
      set(editing, { ...current, pending: null, ...(result?.status === 'success' ? { preview: result.value } : {}) })
    })()
  }
  const write = () => {
    const request = read(editing)
    if (!request || request.pending || !request.preview) return
    set(editing, { ...request, pending: 'save' })
    void (async () => {
      const result = await actions?.save(request)
      const current = read(editing)
      if (!current || current.id !== request.id || current.revision !== request.revision || current.pending !== 'save') return
      if (result?.status === 'success') onClose()
      else set(editing, { ...current, pending: null })
    })()
  }
  return <Stack gap="xs"><Row justify="between" align="center"><Heading level={3}>{state.removing ? t('Remove configuration') : state.originalName ? t('Edit configuration') : t('New configuration')}</Heading><IconButton size="sm" icon="close" label={t('Cancel')} onPress={onClose} /></Row>
    {state.removing ? <Text tone="warning">{t('Remove "{name}" from launch.json. Show the changes, then write.', { name: state.originalName })}</Text> : <Stack gap="xs"><Input label={t('Name')} value={state.form.name} invalid={!state.form.name.trim()} onChange={field('name')} /><Input label={t('Entry point')} placeholder="lib/main.dart" value={state.form.program} onChange={field('program')} /><Select label={t('Mode')} value={state.form.flutterMode || 'default'} options={[{ value: 'default', label: t('Default') }, { value: 'debug', label: t('Debug') }, { value: 'profile', label: t('Profile') }, { value: 'release', label: t('Release') }]} onChange={(v) => field('flutterMode')(v === 'default' ? '' : v)} /><Select label={t('Request')} value={state.form.request} options={[{ value: 'launch', label: t('Launch the app') }, { value: 'attach', label: t('Attach to a running app') }]} onChange={field('request')} /><Input label={t('Device for this configuration')} placeholder={t('Any device id, or empty for the selected device')} value={state.form.deviceId} onChange={field('deviceId')} /><Input label={t('Working directory')} placeholder="." value={state.form.cwd} onChange={field('cwd')} /><Input label={t('Pre-launch task')} placeholder={t('Label of a task in tasks.json')} value={state.form.preLaunchTask} onChange={field('preLaunchTask')} /><Textarea label={t('Flutter arguments')} rows={3} placeholder={t('One argument per line, for example --flavor')} value={state.form.toolArgs} onChange={field('toolArgs')} /><Textarea label={t('App arguments')} rows={3} placeholder={t('One per line, for example --dart-define=KEY=value')} value={state.form.args} onChange={field('args')} /><Textarea label={t('Environment')} rows={3} placeholder={t('KEY=value per line. Stored in plain text.')} value={state.form.env} onChange={field('env')} /><Row gap="xs" wrap><Button size="sm" variant="outline" icon="add" onPress={() => openEditor?.(null, null)}>{t('New')}</Button><Button size="sm" variant="outline" icon="copy" onPress={() => change({ originalName: null, form: { ...state.form, name: `${state.form.name} ${t('copy')}` } }, true)}>{t('Duplicate')}</Button>{state.originalName ? <Button size="sm" variant="outline" tone="danger" icon="delete" onPress={() => change({ removing: true }, true)}>{t('Remove')}</Button> : null}</Row></Stack>}
    <Row gap="xs"><Button size="sm" variant="outline" icon="search" disabled={!!state.pending} onPress={show}>{t('Show changes')}</Button><Button size="sm" icon="check" disabled={!state.preview || state.pending === 'save'} onPress={write}>{t('Write file')}</Button></Row>
    {state.preview ? <Stack gap="none">{state.preview.created ? <Text tone="warning" size="xs">{t('The file will be created.')}</Text> : null}{state.preview.jsonc ? <Text tone="warning" size="xs">{t('Comments and trailing commas in launch.json will be removed.')}</Text> : null}{state.preview.linked ? <Text tone="warning" size="xs">{t('launch.json is a symbolic link; its target is the file that changes: {path}', { path: state.preview.linkTarget ?? '' })}</Text> : null}<Text muted size="xs">{t('{count} configurations will remain in the file.', { count: state.preview.count })}</Text><CodeView code={state.preview.text} language="json" label={t('launch.json after the change')} maxHeight="lg" /></Stack> : <Text muted size="xs">{t('Show the changes before writing.')}</Text>}
  </Stack>
}
