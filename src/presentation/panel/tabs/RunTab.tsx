import { Box, Button, Collapsible, IconButton, Row, Select, Stack, Text, type OrcaNode } from 'orca'
import { read, set } from 'orca'
import { configuration, configs, devices, loadingDevices } from '../state/workspace.ts'
import { devToolsOpen, emulatorsOpen, toolsOpen } from '../state/navigation.ts'
import { build, canRerun, mode, session } from '../state/session.ts'
import { RunOutput } from '../components/RunOutput.tsx'
import { formFromEntry } from '../../../domain/configuration/form.ts'
import { editing, openConfigurationEditor } from '../configuration/state.ts'
import { ConfigEditor } from '../configuration/ConfigEditor.tsx'
import { Devices, type DevicesProps } from '../components/Devices.tsx'
import { runTarget } from '../actions/run.ts'
import { WidgetPicker } from '../components/WidgetPicker.tsx'
import { widgetPicker } from '../state/devtools.ts'
import type { LaunchConfiguration } from '../../../contracts/configuration.ts'
import type { ConfigurationActions } from '../actions/configuration.ts'

export type RunTabProps = { configActions: ConfigurationActions; t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; feedback?: OrcaNode; act: (id: string) => void; selectConfiguration: (name: string) => void; selectDevice: (id: string) => void; openEditor: (name: string | null, entry: LaunchConfiguration | null) => void; openLogs: () => void; openLogEditor: () => void; clearLogs: () => Promise<void>; devices: DevicesProps; devTools: OrcaNode; tools: OrcaNode; widgetActions: { startWidgetPicker(): void; cancelWidgetPicker(): void; openFile(file: string): void; selectedParent: number; onParent(index: number): void } }
export function RunTab({ t, act, feedback, selectConfiguration, selectDevice, openEditor, openLogs, openLogEditor, clearLogs, configActions, devices: deviceProps, devTools, tools, widgetActions }: RunTabProps) {
  const current = read(session); const busy = !!current || ['building', 'cancelling'].includes(read(build)?.state ?? '')
  const target = runTarget(t, act)
  const loadingDevicesList = read(loadingDevices)
  const picker = read(widgetPicker)
  return <Stack gap="sm">
    <ConfigEditor t={t} onClose={() => set(editing, null)} actions={configActions} openEditor={openEditor} />
    {picker?.status === 'selected' || picker?.status === 'error' ? <Box border radius="sm" paddingX="sm" paddingY="sm" gap="sm">
      <WidgetPicker t={t} snapshot={picker} selectedParent={widgetActions.selectedParent} onPick={widgetActions.startWidgetPicker} onCancel={widgetActions.cancelWidgetPicker} onParent={widgetActions.onParent} openFile={widgetActions.openFile} />
      {feedback}
    </Box> : null}
    <Row justify="between" align="center"><Text muted size="xs">{t('Configuration')}</Text><Row gap="none"><IconButton size="sm" icon="add" label={t('New configuration')} tooltip={t('New configuration')} onPress={() => openEditor(null, null)} /><IconButton size="sm" icon="edit" label={t('Edit configurations')} tooltip={t('Edit configurations')} disabled={!read(configs).length} onPress={() => { const name = read(configuration); openEditor(name, read(configs).find((c) => c.name === name) ?? null) }} /></Row></Row>
    <Select label={t('Configuration')} labelHidden value={target.config?.name ?? '__default__'} disabled={busy || !target.configsList.length} options={[{ value: '__default__', label: t('Default') }, ...target.configsList.map((c) => ({ value: c.name, label: c.name }))]} onChange={(v) => { set(mode, ''); selectConfiguration(v === '__default__' ? '' : v) }} />
    {target.config?.preCommand ? <Stack gap="none"><Text tone="warning" size="xs">{t('Before run: {command}', { command: target.config.preCommand })}</Text><Text muted size="xs">{t('Pre-launch tasks stop after 10 minutes.')}</Text></Stack> : null}
    <Select label={t('Device')} value={target.target ?? ''} disabled={busy || !!target.config?.deviceId || !target.choices.length} placeholder={loadingDevicesList ? t('Loading devices…') : t('Select device')} options={target.choices.length ? target.choices : [{ value: 'none', label: loadingDevicesList ? t('Loading devices…') : t('No device'), disabled: true }]} onChange={selectDevice} />
    <Select label={t('Mode')} value={target.runMode} disabled={busy} options={['debug', 'profile', 'release'].map((v) => ({ value: v, label: t(v.charAt(0).toUpperCase() + v.slice(1)) }))} onChange={(v) => set(mode, v)} />
    <Row gap="xs" wrap><Button size="sm" variant="outline" icon="link" disabled={busy} onPress={() => act('attach')}>{t('Attach')}</Button><Button size="sm" variant="outline" icon="refresh" disabled={busy || !read(canRerun)} onPress={() => act('rerun')}>{t('Rerun')}</Button></Row>
    <RunOutput t={t} openLogs={openLogs} openLogEditor={openLogEditor} clearLogs={clearLogs} />
    <Stack gap="xs">
      <Collapsible title={t('Emulators and platforms')} open={read(emulatorsOpen)} onChange={(open) => set(emulatorsOpen, open)}>
        <Box border radius="sm" paddingX="sm" paddingY="xs"><Devices {...deviceProps} /></Box>
      </Collapsible>
      <Collapsible title={t('DevTools')} open={read(devToolsOpen)} onChange={(open) => set(devToolsOpen, open)}>
        <Box border radius="sm" paddingX="sm" paddingY="xs">{devTools}</Box>
      </Collapsible>
      <Collapsible title={t('Tools')} open={read(toolsOpen)} onChange={(open) => set(toolsOpen, open)}>
        <Box border radius="sm" paddingX="sm" paddingY="sm" gap="sm">
          <Row gap="sm" wrap>
            <Button size="sm" variant="outline" icon="download" onPress={() => act('pubGet')}>{t('Pub Get')}</Button>
            <Button size="sm" variant="outline" icon="delete" disabled={busy} onPress={() => act('clean')}>{t('Clean')}</Button>
          </Row>
          {tools}
        </Box>
      </Collapsible>
    </Stack>
  </Stack>
}
