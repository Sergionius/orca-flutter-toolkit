# Changelog

## 1.0.0

First release of Flutter Toolkit for Orca, based on [Orca Flutter](https://github.com/TiagoDanin/Orca-Flutter) by Tiago Danin and contributors.

- One managed `flutter run --machine` or `flutter attach --machine` process per local workspace, Git worktree or folder; switching workspaces keeps the other apps running.
- Reload and restart wait for Flutter's confirmation; Stop waits for the process to exit. Managed sessions end when the plugin reloads.
- Automatic detection of Flutter packages, monorepo package selection, devices, emulators and FVM.
- Panel with Run, Build, DevTools and Tools tabs; Problems and Settings in the header; English and Russian.
- Launch configurations from `.vscode/launch.json` and `tasks.json` (`program`, `cwd`, `env`, `toolArgs`, `deviceId`, `flutterMode`, attach, pre-launch tasks), with an editor that shows the file before writing it.
- Local APK, App Bundle and IPA builds with read-only release signing checks.
- Reload or restart on save, choosing restart for structural changes.
- DevTools, the Flutter sidebar, widget preview, VM service toggles and the DevTools extensions of your packages.
- Optional local agent bridge: `flutter-toolkit status | logs | reload | restart | refresh` and the Flutter Agent Refresh protocol, without VS Code.

See [Credits and license](README.md#credits-and-license).
