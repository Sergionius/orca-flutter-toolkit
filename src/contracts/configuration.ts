export type LaunchConfiguration = {
  name: string
  args: string[]
  preLaunchTask: string | null
  preCommand: string | null
  program?: string | null
  cwd?: string | null
  env?: Record<string, string>
  deviceId?: string | null
  toolArgs?: string[]
  flutterMode?: string | null
  request?: string | null
}

export type ConfigurationList = {
  workspaceId?: string
  configurations?: LaunchConfiguration[]
  selected?: string | null
  text?: string | null
}

export type ConfigurationPreview = {
  text: string
  jsonc: boolean
  created: boolean
  count: number
  linked?: boolean
  linkTarget?: string | null
}

export type ConfigurationWriteResult = (ConfigurationList & { message: string | null }) | ConfigurationPreview

export type EditableConfiguration = {
  originalName: string | null
  configuration: LaunchConfiguration | null
  expected: string | null
  remove?: boolean
  dryRun?: boolean
  acceptReformat?: boolean
}

export type LaunchConfigurationState = {
  name: string | null
  deviceId: string | null
  mode: string | null
  args: string[]
  environment: Record<string, string>
}
