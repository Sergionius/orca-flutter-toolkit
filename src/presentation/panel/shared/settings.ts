export const SETTING_TITLES: Record<string, string> = {
  hotReloadOnSave: 'Hot reload on save', formatOnSave: 'Format Dart on save', sdkMode: 'SDK command', flutterSdkPath: 'Flutter SDK path', agentBridge: 'Local agent bridge', agentAutoRefresh: 'Automatic refresh after agent edits', agentAutoVerification: 'Verify the app after agent refresh', agentScreenshots: 'Allow agent screenshots', agentErrorDetection: 'Detect new app errors', agentAutomaticErrorFeedback: 'Automatically return new errors', agentNetworkInspector: 'Network Inspector for agents', agentWidgetVisualFeedback: 'Visual Widget Picker feedback', panelLanguage: 'Panel language'
}
export const SETTING_DESCRIPTIONS: Record<string, string> = {
  hotReloadOnSave: 'Requests a confirmed hot reload in the matching debug workspace after an explicit Dart file save. Autosave does not trigger it.',
  formatOnSave: 'Runs dart format on a Dart file before an explicit save.', sdkMode: 'Auto uses fvm when the project pins a version (.fvmrc), fvm always uses it, flutter never does.',
  flutterSdkPath: 'Optional SDK root with bin/flutter. Empty uses FLUTTER_ROOT, PATH, then common local installs. Ignored for FVM.',
  agentBridge: 'Allow local clients running as your user to read status and recent logs and request reload or restart. Applies on next launch.',
  agentAutoRefresh: 'Smart chooses reload or restart after an agent finishes. Reload only never restarts automatically; Hot Restart may reset the app state.',
  agentAutoVerification: 'Give the initiating agent the result of the confirmed refresh and live-app observation.',
  agentScreenshots: 'Allow screenshots from the current Run to be shared with the initiating agent.',
  agentErrorDetection: 'Group new Flutter errors, exceptions and overflow diagnostics after a refresh.',
  agentAutomaticErrorFeedback: 'Return only newly detected errors to the verified initiating agent, with loop protection.',
  agentNetworkInspector: 'Share bounded, anonymized network metadata without raw bodies or credentials.',
  agentWidgetVisualFeedback: 'Attach a verified widget selection image when available; text feedback remains available when disabled.',
  panelLanguage: 'Auto follows the Orca interface language.'
}
