import type { AgentSetupApplyInput, AgentSetupCheckInput, AgentSetupInstructionState, AgentSetupPreview, AgentSetupRequest, AgentSetupState, AgentSetupOperationResult } from '../../contracts/agent.ts'
import type { CliInstallation, CliSetup, InstructionApplyResult, InstructionPreview, InstructionSetup, InstructionTarget } from './ports.ts'
import type { WorkspaceContext } from '../session/ports.ts'

type SetupPorts = {
  cli: CliSetup
  instructions: InstructionSetup
  workspace: () => Promise<WorkspaceContext & { workspaceRoot: string | null }>
  packageName: () => string | undefined
}

type StoredPreview = {
  workspaceId: string
  packageName: string | null
  request: AgentSetupRequest
  instruction: InstructionPreview | null
}

const instructionState = (file: AgentSetupInstructionState['file'], preview: InstructionPreview | null): AgentSetupInstructionState => {
  const item = preview?.files.find((entry) => entry.file === file)
  return item
    ? { file, path: item.path, state: item.state, revision: item.revision, preview: item.preview }
    : { file, path: null, state: 'not selected', revision: null, preview: null }
}

export function createAgentSetup(ports: SetupPorts) {
  const previews = new Map<string, StoredPreview>()
  let previewSequence = 0
  let lastRequest: AgentSetupRequest = { cli: true, agents: true, claude: true, location: 'workspace' }

  async function current(input: AgentSetupCheckInput | AgentSetupRequest = {}) {
    const scope = input as AgentSetupCheckInput
    const workspace = await ports.workspace()
    if (scope.workspaceId && scope.workspaceId !== workspace.id) throw new Error('Workspace changed. Try again.')
    if (scope.packageName !== undefined && scope.packageName !== null && scope.packageName !== ports.packageName()) throw new Error('Package changed. Try again.')
    return { workspace, packageName: ports.packageName() ?? null }
  }

  async function state(input: AgentSetupCheckInput = {}): Promise<AgentSetupState> {
    const { workspace, packageName } = await current(input)
    const cli = await ports.cli.status()
    const target = { workspaceRoot: workspace.workspaceRoot ?? workspace.path ?? '', packageRoot: workspace.path, location: lastRequest.location } satisfies InstructionTarget
    const instruction = lastRequest.agents || lastRequest.claude
      ? await ports.instructions.preview(target, { agents: lastRequest.agents, claude: lastRequest.claude })
      : null
    return {
      workspaceId: workspace.id,
      packageName,
      cli: { state: cli.state, version: cli.version, expectedVersion: cli.expectedVersion, pathReady: cli.pathReady, commandPath: cli.commandPath, reason: cli.reason ?? null },
      agents: instructionState('AGENTS.md', instruction),
      claude: instructionState('CLAUDE.md', instruction),
      location: lastRequest.location,
      partial: cli.state !== 'installed' || [instructionState('AGENTS.md', instruction), instructionState('CLAUDE.md', instruction)].some((item) => item.state === 'modified' || item.state === 'corrupt')
    }
  }

  async function prepare(input: AgentSetupRequest): Promise<AgentSetupPreview> {
    const { workspace, packageName } = await current(input)
    if (!input.cli && !input.agents && !input.claude) throw new Error('Select at least one integration component.')
    lastRequest = { ...input }
    const target = { workspaceRoot: workspace.workspaceRoot ?? workspace.path ?? '', packageRoot: workspace.path, location: input.location } satisfies InstructionTarget
    const instruction = input.agents || input.claude
      ? await ports.instructions.preview(target, { agents: input.agents, claude: input.claude })
      : null
    const cli = input.cli ? await ports.cli.status() : null
    const id = `agent-setup-${++previewSequence}`
    previews.set(id, { workspaceId: workspace.id, packageName, request: { ...input }, instruction })
    return { id, workspaceId: workspace.id, packageName, request: { ...input }, cli, instruction: instruction ? { target: instruction.target, paths: [...instruction.paths], files: instruction.files.map((file) => ({ ...file })) } : null }
  }

  async function apply(input: AgentSetupApplyInput): Promise<AgentSetupOperationResult> {
    const { workspace, packageName } = await current(input)
    const stored = previews.get(input.previewId)
    if (!stored || stored.workspaceId !== workspace.id || stored.packageName !== packageName) throw new Error('Agent Integration preview is stale. Prepare it again.')
    previews.delete(input.previewId)
    const cli: CliInstallation | null = stored.request.cli ? await ports.cli.install() : null
    const instructions: InstructionApplyResult | null = stored.instruction ? await ports.instructions.apply(stored.instruction) : null
    return { workspaceId: workspace.id, packageName, cli: cli ? { message: cli.message, installed: cli.installed, state: cli.status.state } : null, instructions }
  }

  async function check(input: AgentSetupCheckInput = {}): Promise<AgentSetupState> {
    return state(input)
  }

  async function update(input: AgentSetupRequest): Promise<AgentSetupOperationResult> {
    const preview = await prepare(input)
    return apply({ workspaceId: preview.workspaceId, packageName: preview.packageName, previewId: preview.id })
  }

  async function remove(input: AgentSetupRequest): Promise<AgentSetupOperationResult> {
    const { workspace, packageName } = await current(input)
    const target = { workspaceRoot: workspace.workspaceRoot ?? workspace.path ?? '', packageRoot: workspace.path, location: input.location } satisfies InstructionTarget
    const instructions = input.agents || input.claude
      ? await ports.instructions.remove(target, { agents: input.agents, claude: input.claude })
      : null
    const cli = input.cli ? await ports.cli.remove() : null
    return { workspaceId: workspace.id, packageName, cli: cli ? { message: cli.message, installed: cli.installed, state: cli.status.state } : null, instructions }
  }

  return { state, prepare, apply, check, update, remove }
}
