export type ProjectWorkspace = {
  id: string
  path: string | null
  workspaceRoot: string | null
  flutter: string
  dart: string
}

export type ProjectContext = {
  workspaceId: string
  isCurrent: () => boolean
}

export type ProjectPorts = {
  workspace: () => Promise<ProjectWorkspace>
  run: (command: string, workspace: ProjectWorkspace, options?: { timeout?: number }) => Promise<{ stdout: string; stderr?: string }>
  terminal: (request: { workspaceId: string; title: string; command: string; enter?: boolean }) => Promise<string>
  openFile: (workspaceId: string, absolute: string, relativePath: string) => Promise<void>
  project: (root: string, requested: string[]) => { present: string[]; extensions: string[] }
  exists: (path: string) => boolean
  folders: (root: string) => string[]
  isFlutterProject: (path: string) => boolean
  openXcode: (path: string) => Promise<void>
  openAndroidStudio: (dir: string, android: string, platform: string) => Promise<void>
  platform: string
}
