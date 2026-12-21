export const SETTING_TITLES: Record<string, string> = {
  hotReloadOnSave: 'Hot reload on save', formatOnSave: 'Format Dart on save', sdkMode: 'SDK command', flutterSdkPath: 'Flutter SDK path', agentBridge: 'Local agent bridge', agentRefresh: 'Agent refresh requests', panelLanguage: 'Panel language'
}
export const SETTING_DESCRIPTIONS: Record<string, string> = {
  hotReloadOnSave: 'Requests a confirmed hot reload in the matching debug workspace after an explicit Dart file save. Autosave does not trigger it.',
  formatOnSave: 'Runs dart format on a Dart file before an explicit save.', sdkMode: 'Auto uses fvm when the project pins a version (.fvmrc), fvm always uses it, flutter never does.',
  flutterSdkPath: 'Optional SDK root with bin/flutter. Empty uses FLUTTER_ROOT, PATH, then common local installs. Ignored for FVM.',
  agentBridge: 'Allow local clients running as your user to read status and recent logs and request reload or restart. Applies on next launch.',
  agentRefresh: 'Respond to local .dart_tool/pi_flutter_refresh requests from Pi, Claude Code or Codex in managed debug sessions. Disable if VS Code handles this package. Requires the agent bridge.',
  panelLanguage: 'Auto follows the Orca interface language.'
}
