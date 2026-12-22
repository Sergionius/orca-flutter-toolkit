import type { IconName } from 'orca'

export type Tool = { id: string; title: string; icon: IconName }
export const TOOL_GROUPS: { title: string; tools: Tool[] }[] = [
  { title: 'Debug', tools: [
    { id: 'inspectWidget', title: 'Inspect Widget', icon: 'search' }, { id: 'cancelInspectWidget', title: 'Cancel Inspect', icon: 'close' },
    { id: 'debugPaint', title: 'Debug Paint', icon: 'edit' }, { id: 'repaintRainbow', title: 'Repaint Rainbow', icon: 'edit' },
    { id: 'slowAnimations', title: 'Slow Animations', icon: 'pause' }, { id: 'debugBanner', title: 'Debug Banner', icon: 'flag' },
    { id: 'paintBaselines', title: 'Baselines', icon: 'code' }, { id: 'performanceOverlay', title: 'Perf Overlay', icon: 'activity' },
    { id: 'overridePlatform', title: 'Platform', icon: 'layers' }, { id: 'toggleBrightness', title: 'Brightness', icon: 'star' },
    { id: 'screenshot', title: 'Screenshot', icon: 'download' }, { id: 'dumpWidgets', title: 'Widget Tree', icon: 'file-text' }, { id: 'dumpRenderTree', title: 'Render Tree', icon: 'file-text' }
  ] },
  { title: 'Project', tools: [
    { id: 'pubGet', title: 'Pub Get', icon: 'download' }, { id: 'pubGetAll', title: 'Pub Get (all)', icon: 'download' }, { id: 'pubUpgrade', title: 'Pub Upgrade', icon: 'upload' },
    { id: 'pubOutdated', title: 'Pub Outdated', icon: 'info' }, { id: 'pubAdd', title: 'Pub Add', icon: 'add' }, { id: 'pubAddDev', title: 'Pub Add (dev)', icon: 'add' },
    { id: 'buildRunner', title: 'build_runner', icon: 'hammer' }, { id: 'genL10n', title: 'Gen L10n', icon: 'globe' }, { id: 'clean', title: 'Clean', icon: 'delete' },
    { id: 'cleanAll', title: 'Clean (all)', icon: 'delete' }, { id: 'dartdoc', title: 'Dart Doc', icon: 'book' }
  ] },
  { title: 'Tests', tools: [{ id: 'test', title: 'Run Tests', icon: 'check' }, { id: 'testCoverage', title: 'Coverage', icon: 'gauge' }] },
  { title: 'SDK', tools: [
    { id: 'createProject', title: 'Create Project', icon: 'add' }, { id: 'doctor', title: 'Flutter Doctor', icon: 'check' }, { id: 'upgrade', title: 'Flutter Upgrade', icon: 'download' },
    { id: 'widgetPreview', title: 'Widget Preview', icon: 'layers' }, { id: 'openInXcode', title: 'Open in Xcode', icon: 'code' }, { id: 'openInAndroidStudio', title: 'Open in Android Studio', icon: 'code' },
    { id: 'copyVmServiceUri', title: 'Copy VM URI', icon: 'copy' }, { id: 'copyDtdUri', title: 'Copy DTD URI', icon: 'copy' }
  ] }
]
