import { Button, Grid, Heading, IconButton, List, ListItem, Row, Stack, Text, shell } from 'orca'
import { read, set } from 'orca'
import { session } from '../state/session.ts'
import { project } from '../state/workspace.ts'
import { fallback } from '../state/operations.ts'
import { widgetTree } from '../state/devtools.ts'
import { WidgetTree } from '../components/WidgetTree.tsx'
import { DEVTOOLS_PAGES as SHARED_DEVTOOLS_PAGES } from '../../../domain/devtools/pages.ts'
import type { IconName } from 'orca'

export function DevToolsTab({ t, workspaceId, openPage, loadWidgetTree, openFile, guarded }: { t: (text: string, vars?: Record<string, string | number | boolean | null | undefined>) => string; workspaceId: string | null; openPage: (page: string) => void; loadWidgetTree: () => void; openFile: (file: string) => void; guarded: (work: () => Promise<string | void | null>) => Promise<void> }) {
  const link = read(fallback); const running = read(session) !== null; const { extensions } = read(project); const tree = read(widgetTree)?.workspaceId === workspaceId ? read(widgetTree) : null
  const pages = SHARED_DEVTOOLS_PAGES.map((page) => ({ ...page, icon: page.icon as IconName, needsSession: page.id === 'inspector' || page.id === 'logging' }))
  return <Stack gap="xs">
    <Row justify="between"><Heading>DevTools</Heading><IconButton icon="open-external" label={t('Open DevTools in the browser')} onPress={() => openPage('')} /></Row>
    {link ? <Stack gap="xs"><Text muted>{link.message}</Text><Button icon="open-external" onPress={() => void guarded(async () => { const { opened } = await shell.openExternal(link.externalUrl); if (opened && read(fallback)?.externalUrl === link.externalUrl) set(fallback, null); return null })}>{t('Open in browser')}</Button></Stack> : null}
    <Grid columns={2} gap="xs">{[0, 1].map((column) => <List key={column} label={column === 0 ? t('DevTools pages') : t('More DevTools pages')}>
      {pages.filter((_, i) => i % 2 === column).map((page) => <ListItem key={page.id} icon={page.icon} title={page.title} disabled={page.needsSession && !running} onPress={() => openPage(page.id)} />)}
    </List>)}</Grid>
    <WidgetTree t={t} tree={tree} running={running} load={loadWidgetTree} openFile={openFile} />
    {extensions.length ? <><Heading>{t('DevTools Extensions')}</Heading><List label={t('DevTools Extensions')}>{extensions.map((name) => <ListItem key={name} icon="puzzle" title={name} disabled={!running} onPress={() => openPage(`${name}_ext`)} />)}</List></> : null}
  </Stack>
}
