# Changelog

## 1.1.0

- **Tests** tab: the test files of the package; **Run host tests** streams `flutter test --machine` into a tree of files, groups and tests with pass/fail/skip marks, durations, messages and stack traces. Run a test alone from the tree, open its file, rerun what failed. **Collect coverage** shows line coverage per file from a fresh LCOV report. With `integration_test/` files, **Run integration tests** runs them on a device you pick.
- **Packages** view (header icon): direct and dev dependencies as `pub outdated` sees them, with whether `pub upgrade` or only `--major-versions` reaches the latest version, and discontinued, retracted or advisory flags; add, remove and upgrade run `pub` in a terminal.
- The tabs sit on two short rows so the panel fits in Russian as well as English.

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
