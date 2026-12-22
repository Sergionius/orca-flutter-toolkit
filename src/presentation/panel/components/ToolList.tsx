import { Grid, List, ListItem } from 'orca'
import type { Tool } from '../shared/tool-groups.ts'

export function ToolList({ tools, run, t }: { tools: Tool[]; run: (id: string) => void; t: (text: string) => string }) {
  return <Grid columns={2} gap="xs">{[0, 1].map((column) => <List key={column} label={column === 0 ? t('Tools') : t('More tools')}>
    {tools.filter((_, i) => i % 2 === column).map((tool) => <ListItem key={tool.id} icon={tool.icon} title={t(tool.title)} onPress={() => run(tool.id)} />)}
  </List>)}</Grid>
}
