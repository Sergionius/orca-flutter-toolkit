import { availableProjectPlatforms, PLATFORMS } from '../../domain/projects/platforms.ts'
import { isAbsolutePath, isInside, joinPath, relativePath, resolvePath } from '../../domain/projects/analysis.ts'
import { isProjectTool, type ProjectCommand, type ProjectPorts } from './ports.ts'

export function createProjectsService(ports: ProjectPorts) {
  const workspace = () => ports.workspace()
  const toolPath = (workspace: Awaited<ReturnType<ProjectPorts['workspace']>>, tool: string): string => {
    if (!isProjectTool(tool)) throw new Error(`Unknown project tool: ${tool}`)
    return workspace[tool]
  }
  async function runCommand(command: ProjectCommand) {
    const ws = await workspace()
    return ports.command({
      workspaceId: ws.id,
      workspaceRoot: ws.workspaceRoot,
      path: ws.path,
      title: command.title,
      tool: toolPath(ws, command.tool),
      args: command.args,
      enter: command.enter
    })
  }
  async function openFile(file: string) {
    const ws = await workspace()
    const absolute = typeof file === 'string' && !isAbsolutePath(file) ? resolvePath(joinPath(ws.path ?? '.', file)) : file
    if (!ws.path || typeof absolute !== 'string' || !isInside(ws.path, absolute)) throw new Error('That file is not in the focused workspace')
    const shown = relativePath(ws.path, absolute).replaceAll('\\', '/')
    await ports.openFile(ws.id, absolute, shown)
    return `Opened ${shown}`
  }
  async function project(platformTypes: string[] = []) {
    const ws = await workspace()
    if (!ws.path) return { platforms: [], extensions: [] }
    const info = ports.project(ws.path, platformTypes)
    return { platforms: availableProjectPlatforms(info.present, platformTypes), extensions: info.extensions }
  }
  async function enablePlatform(platform: string, context?: import('./ports.ts').ProjectContext) {
    if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform: ${platform}`)
    if (context && !context.isCurrent()) throw new Error('Workspace changed')
    const ws = await workspace()
    if (!ws.path) throw new Error('This needs a local workspace')
    if (context && (context.workspaceId !== ws.id || !context.isCurrent())) throw new Error('Workspace changed')
    try {
      const { stdout } = await ports.run(`${ws.flutter} config --machine`, ws)
      if (context && !context.isCurrent()) throw new Error('Workspace changed')
      if (JSON.parse(stdout.slice(stdout.indexOf('{')))[`enable-${platform}`] === false) {
        await ports.run(`${ws.flutter} config --enable-${platform}`, ws)
        if (context && !context.isCurrent()) throw new Error('Workspace changed')
      }
    } catch (error) {
      if (context && !context.isCurrent()) throw new Error('Workspace changed')
      // create reports unavailable platforms
    }
    if (context && !context.isCurrent()) throw new Error('Workspace changed')
    return ports.terminal({ workspaceId: ws.id, title: `Flutter: Enable ${platform}`, command: `${ws.flutter} create --platforms ${platform} --empty .` })
  }
  async function allProjects(task: string) {
    const ws = await workspace()
    if (!ws.path) throw new Error('This needs a local workspace')
    const projects = ports.folders(ws.workspaceRoot ?? ws.path).filter(ports.isFlutterProject)
    if (!projects.length) throw new Error('No Flutter projects found in this workspace')
    const args = task === 'clean' ? 'clean' : 'pub get'
    const failed: string[] = []
    for (const dir of projects) {
      try { await ports.run(`${ws.flutter} ${args}`, { ...ws, path: dir }, { timeout: 300_000 }) }
      catch { failed.push(dir.split(/[\\/]/).pop() ?? dir) }
    }
    const done = projects.length - failed.length
    if (failed.length) throw new Error(`flutter ${args} failed in: ${failed.join(', ')} (${done} ok)`)
    return `flutter ${args}: ${done} project${done === 1 ? '' : 's'}`
  }
  async function openInXcode() {
    if (ports.platform !== 'darwin') throw new Error('Xcode is only available on macOS')
    const ws = await workspace()
    const target = ['ios', 'macos'].map((platform) => joinPath(ws.path ?? '', platform, 'Runner.xcworkspace')).find(ports.exists)
    if (!target) throw new Error('No ios/Runner.xcworkspace or macos/Runner.xcworkspace in this workspace')
    await ports.openXcode(target)
    return `Opened ${relativePath(ws.path as string, target)}`
  }
  async function openInAndroidStudio() {
    const ws = await workspace()
    const android = joinPath(ws.path ?? '', 'android')
    if (!ports.exists(android)) throw new Error('No android folder in this workspace')
    const { stdout } = await ports.run(`${ws.flutter} config --machine`, ws)
    const dir = JSON.parse(stdout.slice(stdout.indexOf('{')))['android-studio-dir']
    if (typeof dir !== 'string') throw new Error('Android Studio not found. Run: flutter config --android-studio-dir <path>')
    await ports.openAndroidStudio(dir, android, ports.platform)
    return 'Opened android in Android Studio'
  }
  return { runCommand, openFile, project, enablePlatform, allProjects, openInXcode, openInAndroidStudio }
}
