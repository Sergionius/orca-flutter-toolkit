# Flutter Toolkit for Orca

![Flutter Toolkit: run, reload and build in your workspace](assets/cover.webp)

![The Flutter panel in Orca: a debug session running on an iOS simulator](docs/media/panel-run.png)

Run Flutter apps in separate [Orca](https://orca.dev) workspaces, switch between them without losing a debug session, and see whether Flutter confirmed a reload or restart. Inspect apps with DevTools, [build locally](#local-build), or let a [local coding agent](#local-agents-macos-and-linux) request a refresh. No VS Code or AI account required.

**Verification.** Tested on macOS: two managed app sessions, iOS Simulator and Android emulator runs with confirmed reload and restart, a physical iPhone run, local APK/App Bundle and Web builds, and emulator GPS commands. Windows and Linux builds, signed IPA export, and a successful macOS build on this Xcode installation are not verified; `flutter build macos --debug` failed with a conflicting deployment-target error in a temporary project.

## What it does

| Area | Features |
| --- | --- |
| Run | One managed `flutter run --machine` or `flutter attach --machine` process per local workspace. Switching workspaces changes the controls without stopping the other apps. Recent output and build progress appear in the panel. |
| Hot reload | Reload and restart use the running app ID and wait for a successful `app.restart` result. Stop waits for process exit. Optional reload on save. |
| Debug tools | Widget inspector (and cancel), debug paint, repaint rainbow, slow animations, debug banner, baselines, performance overlay, platform, brightness, screenshot, widget and render tree dumps. Debug toggles use the VM service; screenshots use the Flutter CLI. The DevTools tab also shows a read-only widget summary tree of the running app; opening a node opens its source file (files of the SDK or packages keep their location but never open). |
| Flutter sidebar | `Flutter: Open Sidebar` opens the same sidebar the VS Code extension shows (Debug Sessions, Devices, DevTools, DevTools Extensions) in a browser tab inside Orca, split to the right. DevTools draws it; the plugin provides the `Editor` service in the Dart Tooling Daemon (devices, debug sessions, select device, enable platform, hot reload and restart, open DevTools page, navigate to code). |
| DevTools | Inspector, Performance, CPU Profiler, Memory, Network, Logging, App Size, Deep Links, DTD Tools and the extensions of your packages (`/<name>_ext`) open in a tab inside Orca, connected to the running app. The plugin starts its own DTD and DevTools server, and registers the app's VM service in DTD. |
| Widget Preview | `Flutter: Start Widget Preview` runs `flutter widget-preview start --machine --web-server` wired to the same DTD and DevTools server, and opens it in a tab inside Orca. |
| Devices | Device list from `flutter devices --machine` with the selected one marked, "Enable web/macos/android for this project" for the platforms of your devices and emulators that the project lacks (`flutter config --enable-<p>` if disabled, then `flutter create --platforms <p> --empty .`, as Dart-Code does), emulator list and launch. Installed Android system images, AVD creation command prepared for explicit terminal confirmation, and GPS presets for the selected emulator. Native errors of the selected emulator can be read on demand or streamed live until you stop it; device logs may include other apps and are never sent to an agent. Read-only SDK facts (Flutter, Dart, DevTools versions and the FVM pin) are shown in the Tools tab; upgrades stay in your terminal. Pressing the device in the status bar switches to the next one. |
| Status bar | Selected device and run state (idle, starting, running, reloading, restarting). |
| Problems | `dart analyze` results in a list. Clicking a problem opens the file. Dart Fix and Dart Format buttons. |
| Project | Pub get, upgrade, outdated and add (and add dev), build_runner, gen-l10n, clean, get and clean for all projects, dart doc, tests and coverage, Flutter doctor, upgrade and create, open in Xcode and Android Studio, copy the VM service and DTD URIs. |
| Files | Dart syntax highlighting; files and widgets can be created through the editor, CLI or an agent without duplicate plugin shortcuts. |

## FVM

Every command runs through `fvm flutter` and `fvm dart` when the project pins a version with `.fvmrc` (or the legacy `.fvm/fvm_config.json`) in the project or a parent folder. Otherwise it uses the optional `flutterSdkPath` setting (SDK root containing `bin/flutter`), then `FLUTTER_ROOT`, PATH, then conventional local install locations. Set the SDK path in the panel if Orca's worker cannot see the PATH of your terminal. The `sdkMode` setting forces FVM or direct Flutter.

## Install

Install Orca 1.4.259 or newer and provide Flutter via an SDK path, `FLUTTER_ROOT`, a conventional local install or PATH (FVM must be on PATH when selected). If switching from Orca Flutter, stop all managed apps and builds and unload the old plugin first: the plugins share command names, while their settings are separate.

```sh
orca plugin install Sergionius/orca-flutter-toolkit
```

Or find **Flutter Toolkit** in Settings → Plugins, or on its [directory page](https://orca.dev/plugins/sergionius/orca-flutter-toolkit). Review the access Orca lists and approve it: the plugin runs its worker under your account to start Flutter, read your project and write `.vscode/launch.json` from the configuration editor. Only use it in trusted workspaces.

To run a development checkout instead:

```sh
git clone https://github.com/Sergionius/orca-flutter-toolkit.git
cd orca-flutter-toolkit
orca plugin dev load .
```

Orca prints an approval fingerprint on the first call; after a change that adds access, reload with `orca plugin dev reload . --approve <fingerprint>`.

## Use

Select a local Flutter workspace, a Git worktree or a plain folder. The state and the **Run**, **Reload**, **Restart** and **Stop** controls stay at the top of the panel. Below them is one compact navigation row: **Run**, **Build**, **Tests** and **Logs**.

- **Run**: package (in a monorepo), configuration, device and mode, Attach and Rerun, recent application output in **Run output**, emulators and platforms, DevTools and Tools.
- **Build**: local APK, App Bundle, IPA, iOS app, Web, macOS, Linux and Windows builds where the host and project support them, with recent build history per workspace and package. A past target must be started explicitly; verified output folders can be opened.
- **Tests**: the test files of the package; **Run all tests** streams `flutter test --machine` into a tree of files, groups and tests with pass/fail/skip marks, durations, messages and stack traces. Select a test to run the tests whose full name contains its name (its file limits the run), open its file, or rerun what failed. When the package has `integration_test/` files, **Run host tests** and **Run integration tests** replace **Run all tests**, and integration tests need a device you pick first. With **Collect coverage** the run also shows line coverage per file (a fresh LCOV report each time). Integration tests run on a device you pick.
- **Logs**: the full in-memory application-log history with search, level filters, paging, copy and clear actions. It is separate from Native logs, Build output and Test output.

**Run output** is a compact mini-console showing the latest application messages and linking directly to **Logs**. In **Logs**, messages appear oldest first in a bounded scrollable area. Scrolling is manual: the current Orca SDK exposes no supported scroll-position API or change event, so the panel does not guarantee automatic scrolling to the newest message. Use **Earlier** to page back through history and **Latest** to return to current messages; a notice appears when new messages arrive while an older page is open. Search is case-insensitive text matching, and the level filter can show all, info, warnings or errors. Copy exports the records matching the current filters, including their time and level. Clear requires confirmation and removes application history without stopping the app; new messages continue to arrive afterward. The panel can keep a completed run's history until a new run or context replaces it. Each run keeps at most 2,000 records and 2 MiB of UTF-8 message content; one message is capped at 64 KiB with a visible truncation marker. When a limit is reached, the oldest records are evicted and Logs reports that the history is incomplete. History is memory-only and is not persisted across worker restarts.

**Packages** (your direct and dev dependencies as `pub outdated` sees them: the version in the lockfile, the latest, whether `pub upgrade` can reach it or only `--major-versions`, discontinued, retracted or advisory flags; upgrade, remove and add run `pub` in a terminal), **Problems** (analyzer results with a filter for errors, warnings and info) and **Settings** (the plugin settings below, applied immediately) open from the icons in the header.

On **Run**, **Emulators and platforms**, **DevTools** and **Tools** are independent collapsible sections. They are closed on first opening and each section remembers its open/closed state separately for the current workspace; opening one does not close the others. DevTools contains its existing Widget tree and DevTools Extensions actions, while Tools keeps the existing debug, project, test, SDK, localization and native-device actions. Collapsing a section or changing tabs does not stop a running operation or Native log stream.

The panel follows the Orca interface language (English or Russian); `panelLanguage` forces one. The managed processes belong to the plugin worker, not a terminal: stop them before reloading the plugin. Sessions are not restored across worker restarts.

The sidebar icon is global. In workspaces without a Flutter SDK dependency the plugin hides the status items and skips device discovery. **Check again** rescans after creating a project. Discovery checks up to 500 directories, four levels deep, skipping hidden, generated and symlinked directories.

Controls:

- The Flutter panel in the right sidebar, with a button for every action.
- The command palette (`Ctrl+Shift+J`): type `Flutter`.
- Shortcuts: Run `Ctrl+Shift+X`, Hot Reload `Ctrl+Shift+L`, Hot Restart `Ctrl+Shift+K`, Doctor `Ctrl+Shift+S`, Run Tests `Ctrl+Shift+U`, Create Project `Ctrl+Shift+P`. They are Cmd on macOS.

Settings, in the panel's **Settings** tab or under the plugin in Orca's Settings:

| Setting | Default | Effect |
| --- | --- | --- |
| `agentBridge` | on | Exposes a private Unix socket for your local account while a package runs. Re-launch after changing this setting. |
| `agentRefresh` | on | Handles Flutter Agent Refresh v1 requests during managed debug sessions. Requires `agentBridge`. |
| `hotReloadOnSave` | on | Reloads or restarts the matching debug app after an explicit save of a Dart file within its root. Autosave does not trigger it. |
| `formatOnSave` | off | Runs `dart format` on a Dart file before an explicit save. |
| `sdkMode` | auto | `auto` follows the FVM pin, `fvm` always uses FVM, `flutter` never does. |
| `flutterSdkPath` | empty | Optional absolute SDK root. Used for direct Flutter/Dart, not FVM. |
| `panelLanguage` | auto | Panel language: `auto` follows the Orca interface, `en` or `ru` forces one. |

## Local agents (macOS and Linux)

Start a debug app in Orca. From a development checkout, put the CLI on PATH once (Node 20+):

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/bin/flutter-toolkit.ts" ~/.local/bin/flutter-toolkit
```

Run inside the Flutter package or pass `--project /path/to/package`. No VS Code, TCP server, agent account or cloud API is needed. The CLI resolves the nearest `pubspec.yaml` and only contacts that package, even when a different Orca tab is active. CLI diagnostics require an active managed Flutter session exposed through the package's private Agent Bridge; they do not read a completed session after its socket closes. The panel is different: it can retain the completed run's application-log history in memory until a new run or context replaces it.

```sh
flutter-toolkit status --json
flutter-toolkit logs
flutter-toolkit logs --tail 100
flutter-toolkit logs --level error
flutter-toolkit logs --since 5m
flutter-toolkit logs --since 10m --level warning
flutter-toolkit logs --tail 50 --follow
flutter-toolkit logs --follow --json
flutter-toolkit logs --project /path/to/package --tail 200 --json
flutter-toolkit reload
flutter-toolkit restart
flutter-toolkit refresh lib/widgets/header.dart lib/models/user.dart --json
```

`refresh` takes an explicit list of changed files relative to the current directory (or `--project`). It skips unrelated files, prefers restart for startup, DI, routing, models, generated code, assets, localization and pubspec changes, and otherwise reloads Dart UI code. It does not inspect arbitrary diffs, run pub get, regenerate code, or rebuild native plugins. Use `restart` explicitly for structural changes and a fresh Run after native changes. Restart resets app state. Exit 0 = success or skipped, 2 = usage, 3 = no session, 6 = failure. `logs` is the recent app output and may contain sensitive application data. Reading it requires an explicit local CLI command or panel action; do not share it blindly. Native logs, device-wide logs and other workspace data are not sent to agents.

`logs` applies `--since` and `--level` before `--tail`; `--since` accepts a positive interval such as `5m`, `2h` or `1d`, and its time boundary is captured once at command start. `--tail` accepts 1–2,000 matching records. Without extended flags, `logs` keeps the compatible legacy output of the latest 60 messages. `--follow` prints the initial selection and then polls for newer records every 500 ms using record IDs, so identical messages are not deduplicated by text. It reports evicted ranges, stops when the managed app ends or its socket disappears, does not attach to a later run, and can be ended with Ctrl+C without stopping Flutter.

One-shot `--json` writes one JSON object containing the compatible `logs` array plus structured records and history metadata for an extended read. `--follow --json` writes NDJSON: one complete JSON event per line for data, skipped history and observation completion; diagnostic warnings do not get mixed into JSON stdout. Closed stdout is handled for pipelines. The CLI uses the private Agent Bridge and does not provide a streaming server or persistent subscription.

A short diagnostic workflow is:

```sh
flutter-toolkit status --json
flutter-toolkit logs --since 5m --level error --tail 50
flutter-toolkit logs --follow --level warning
# inspect the output, then press Ctrl+C
flutter-toolkit status --json
```

The final status check confirms that observation did not stop the Flutter app. The optional [Flutter Agent Refresh](https://github.com/Sergionius/flutter-agent-refresh) client already decides when a Pi, Claude Code or Codex turn is complete and which operation to request. Its default sender writes `.dart_tool/pi_flutter_refresh/request.json`; the plugin checks the request ID, age, package and mode, then replies under `responses` only after a Flutter response. No agent configuration is installed automatically. Use a single responder per project: close the VS Code workspace or turn off its bridge if Orca is managing the session. Sender output may still refer to Dart-Code. Do not schedule an extra CLI refresh in a turn already covered by automatic refresh. Agents without that client can invoke `flutter-toolkit refresh` once after editing. Only the signal directory is watched, not all project files.

## Local build

Stop the current app, select a launch configuration if needed, and open the **Build** tab. Choose APK (debug/release), Android App Bundle or IPA (release), Web, iOS app, or a supported desktop target. Only targets available on this host are offered, and the project's platform folder must exist. Before a release APK, App Bundle or IPA, the tab shows read-only signing checks: a release build type signed with the debug keystore, a missing `android/key.properties` or keystore file (common in fresh worktrees), signing values that come from the environment, or no iOS development team for the Release configuration. They read the Gradle and Xcode files only, never key passwords; a warning does not block the build and a pass does not prove that the artifact can be published. Click **Start build**, or **Cancel** while running. The configuration supplies cwd, environment, pre-launch task, target, flavor, dart defines, build name and number; debugger and device flags are ignored. Pre-launch tasks receive that environment and stop after 10 minutes. Recent results are stored per workspace and package, without defines or raw logs; select a past target and press **Start build** to repeat using the *current* configuration, or open a verified output folder. Review project scripts before building. Flutter uses the project's signing settings. A successful local build does not verify store eligibility, upload anything or invoke CDT.

## Launch configurations

Run reads the selected package's `.vscode/launch.json` and
`.vscode/tasks.json`, like Dart-Code:

- The **Configuration** selector on the **Run** tab lists every `dart`/`flutter` entry. Pick one to
  select it. Device and configuration choices are stored per workspace and resolved again on each run.
- The pencil next to it opens an editor for the selected entry (name, entry point, mode, launch or attach,
  device, working directory, pre-launch task, Flutter and app arguments one per line, `KEY=value`
  environment); the plus adds one, and an existing entry can be duplicated or removed. **Show changes**
  returns the whole `launch.json` as it will be written; **Write file** is enabled only after that. A file
  edited on disk meanwhile is never overwritten. Rewriting drops comments and trailing commas, which the
  preview says; other entries and fields the editor does not show are kept. `env` values are stored in
  plain text, as in VS Code.
- Run, Profile, Release and Attach append that entry's `args` (`--flavor uat --no-dds` …) and run its
  `preLaunchTask` command separately before starting Flutter. A nonzero task exit cancels the launch.
- `preLaunchTask` matches a `label` in `.vscode/tasks.json`; a task with no `command` is skipped.
- No entry selected: `flutter run --machine` with the selected mode and device.
- Supports `program` (Flutter target), `cwd` inside the workspace, `toolArgs`, `deviceId`, `flutterMode`, `request: attach`, and string task arguments. Explicit target/device flags take precedence over configuration fields, then the panel device. Run honors `flutterMode`; dedicated Profile/Release actions override it.
- `${workspaceFolder}`, `${workspaceRoot}` and `${workspaceFolderBasename}` expand in launch paths, arguments and environment values. VS Code commands, inputs and task dependency graphs are not implemented.
- `env` and arguments are passed directly to the Flutter child process, not through terminal history. The `preLaunchTask` command itself runs in a separate shell. Review it before starting a project and use trusted repositories only.
- A `launch.json` or `tasks.json` that does not parse fails Run with the parse error instead of falling back to plain `flutter run`.

SSH workspaces have no local files, so the list is empty there.

## Limits

Orca has no contribution point for these, so they are not part of the plugin:

- Breakpoints and stepping in the editor. DevTools has a debugger page, and it opens in a tab.
- Completion, hover and quick fixes (no language server support).
- Inline snippets and new-file templates. Create files directly or ask an agent instead.
- Commands on the active editor file (go to super, imports, tests, sort members, toggle comment kind, fix all in workspace).
- The Flutter Property Editor. The page needs the cursor position of the active editor (`Editor.getActiveLocation`) and the analysis server over DTD. Orca gives plugins no cursor events, so it loads and never shows a widget.
- Panels inside the Orca sidebar for DevTools. A panel frame cannot embed a page (`frame-src 'none'`, no network), so DevTools, the sidebar and the widget preview are browser tabs opened with `orca tab create`. This needs the `orca` CLI; the plugin looks for `ORCA_CLI`, the macOS app bundle and `orca` on PATH.
- DevTools pages and the sidebar need a local workspace, since the plugin starts `dart tooling-daemon` and `dart devtools` there. They stop when the worker restarts; pids are kept in plugin storage and stopped on the next start.

Also not implemented: creating emulators, opening in Android Studio or Xcode. An explicit SDK path is supported; Windows `.bat` launchers remain untested.

Managed sessions, device discovery and FVM detection require local workspaces. The worker must be able to start Flutter from a configured or discoverable SDK, or FVM from PATH. Tested on macOS, not with Windows `.bat` launchers.

## Development

```
orca plugin test .
orca plugin check .
orca plugin validate .
```

The tests check the parsers against real CLI output, `dart format` through the real `dart`, and that the manifest, the worker and the panel agree on command and request names.

Run `npm test` for the worker tests without Orca; test files under `src/` are discovered recursively (except the Orca-only `src/panel.test.ts`). Run `npm run typecheck:worker` for the worker typecheck, `npm run typecheck:panel` for the panel typecheck, or `npm run typecheck` for both. Orca author declarations are vendored under `types/` (generated by `orca plugin types`, Orca MIT); when available, the local `.orca/types/` takes precedence. Run `npm run check:architecture` to verify the production dependency graph. Its single role matrix is: serializable `contracts`; pure `domain`; `application` over domain/application/contracts; infrastructure-facing `adapters` over domain, adapters, contracts and type-only application ports; `presentation/shared` over contracts/shared; panel presentation over contracts/shared/domain and Orca; worker presentation over contracts/shared types. `composition`, the worker entrypoint and CLI are assembly roles. The checker applies these boundaries to direct, transitive, dynamic, type-only and re-exported imports, resolves extensionless/index/JavaScript-specifier TypeScript modules, rejects infrastructure globals in clean layers, and detects cycles. `npm run test:architecture` runs reason-specific negative fixtures and positive fixtures for the allowed directions; each negative assertion checks the reported source path and violation reason. The worker composition root is `src/composition.ts`; `main.ts`, `src/panel.tsx`, `src/panel.test.ts`, `src/panel.check.ts`, and `bin/flutter-toolkit.ts` remain the stable entry paths. Use `orca plugin release-entry .` to check the committed install tree without publishing a release. The repository includes the required Dart grammar directly.

## Credits and license

Flutter Toolkit is independently maintained by [Sergionius](https://github.com/Sergionius). It is based on [Orca Flutter by Tiago Danin and contributors](https://github.com/TiagoDanin/Orca-Flutter), with the original history and [MIT license](LICENSE) preserved.

- Dart grammar: [dart-lang/dart-syntax-highlight](https://github.com/dart-lang/dart-syntax-highlight), [BSD-3-Clause](syntaxes/dart-LICENSE.txt).

Flutter is a trademark of Google LLC. This community plugin is not affiliated with or endorsed by Google or Orca.
