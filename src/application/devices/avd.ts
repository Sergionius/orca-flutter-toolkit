import type { DeviceWorkspace } from './ports.ts'

export type SystemImage = { id: string; label: string }
export type AvdCreatePlan = { file: string; args: string[] }
export type AvdPorts = {
  workspace: () => Promise<DeviceWorkspace>
  sdkRoot: () => string | null
  images: (sdk: string) => SystemImage[]
  createPlan: (name: unknown, image: string, images: SystemImage[], sdk: string, home: string) => AvdCreatePlan
  terminal: (request: { workspaceId: string; title: string; command: string; enter?: boolean }) => Promise<string>
  quote: (value: string) => string
  home: () => string
  isCurrent: (id: string) => Promise<boolean>
}

export function createAvdService(ports: AvdPorts) {
  async function androidImages() {
    const workspace = await ports.workspace()
    const sdk = ports.sdkRoot()
    return { workspaceId: workspace.id, images: sdk ? ports.images(sdk) : [] }
  }

  async function prepareAvd(input: { workspaceId?: string; image?: string; name?: string } = {}) {
    const workspace = await ports.workspace()
    if (!workspace.path || workspace.id !== input.workspaceId) throw new Error('Workspace changed. Try again.')
    const sdk = ports.sdkRoot()
    if (!sdk) throw new Error('Android SDK system images are not installed locally.')
    const plan = ports.createPlan(input.name ?? '', input.image ?? '', ports.images(sdk), sdk, ports.home())
    if (!(await ports.isCurrent(workspace.id))) throw new Error('Workspace changed. Try again.')
    await ports.terminal({
      workspaceId: workspace.id,
      title: 'Flutter: Create Android Emulator',
      command: `${ports.quote(plan.file)} ${plan.args.map(ports.quote).join(' ')}`,
      enter: false
    })
    return 'Review the AVD command in the terminal and press Enter to create it. No SDK packages will be installed.'
  }

  return { androidImages, prepareAvd }
}
