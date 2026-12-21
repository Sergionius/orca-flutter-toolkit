import { Button, Collapsible, Input, List, ListItem, Row, Stack, Text } from 'orca'
import { read, set } from 'orca'
import { devices, emulators, project, selected } from '../state/workspace.ts'
import { avdImage, avdImages, avdName, gpsPreset } from '../state/device.ts'

export type DevicesProps = { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; guarded: (work: () => Promise<string | void | null>) => void; enablePlatform: (platform: string) => void; launchEmulator: (id: string) => void; loadImages: () => void; prepareAvd: () => void; setGps: () => void }
export function Devices({ t, guarded, enablePlatform, launchEmulator, loadImages, prepareAvd, setGps }: DevicesProps) {
  const list = read(devices); const platforms = read(project).platforms
  const running = new Set(list.map((d) => d.emulatorId).filter(Boolean)); const offline = read(emulators).filter((e) => !running.has(e.id))
  const chosen = list.find((d) => d.id === read(selected))
  const gpsCandidate = chosen && ((chosen.platformType === 'android' && /^emulator-[0-9]+$/.test(chosen.id)) || (chosen.platformType === 'ios' && /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/.test(chosen.id)))
  return <Stack gap="xs">
    {!offline.length && !platforms.length && !gpsCandidate ? <Text muted>{t('No additional devices')}</Text> : null}
    <Collapsible title={t('Android system images')}><Button size="sm" variant="outline" onPress={loadImages}>{t('List installed images')}</Button>
      {read(avdImages) !== null ? <Stack gap="xs"><Text muted size="xs">{!read(avdImages)?.length ? t('No installed Android system images.') : null}</Text><List label={t('Android system images')}>{(read(avdImages) ?? []).map((image) => <ListItem key={image.id} title={image.label} description={image.id === read(avdImage) ? t('Selected') : ''} onPress={() => set(avdImage, image.id)} />)}</List><Input label={t('New emulator name')} value={read(avdName)} onChange={(v) => set(avdName, v)} /><Text muted size="xs">{t('The command is typed but not run. Review it and press Enter in the terminal to create the AVD; nothing is downloaded.')}</Text><Button size="sm" disabled={!read(avdImage) || !/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(read(avdName))} onPress={prepareAvd}>{t('Prepare AVD creation')}</Button></Stack> : null}
    </Collapsible>
    {gpsCandidate ? <Collapsible title={t('Emulator GPS')}><Text muted size="xs">{t('Select a preset, then confirm. Physical devices are refused.')}</Text><Row gap="xs"><Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'cupertino')}>Cupertino</Button><Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'london')}>London</Button></Row>{read(gpsPreset) ? <Text size="xs">{t('Location')}: {read(gpsPreset) === 'cupertino' ? 'Cupertino (37.3349, -122.009)' : 'London (51.5074, -0.1278)'}</Text> : null}{chosen?.platformType === 'ios' ? <Button size="sm" variant="outline" onPress={() => set(gpsPreset, 'clear')}>{t('Clear simulated location')}</Button> : null}<Button disabled={!read(gpsPreset)} onPress={setGps}>{t('Set GPS on selected emulator')}</Button></Collapsible> : null}
    <List label={t('Platforms')}>{platforms.map((p) => <ListItem key={p} title={t('Enable {platform} for this project', { platform: p })} onPress={() => enablePlatform(p)} />)}</List>
    {offline.length ? <><Text muted size="xs">{t('Offline Emulators')}</Text><List label={t('Offline Emulators')}>{offline.map((e) => <ListItem key={e.id} icon="play" title={e.name} description={e.platform} onPress={() => launchEmulator(e.id)} />)}</List></> : null}
  </Stack>
}
