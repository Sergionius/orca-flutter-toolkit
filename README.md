# Flutter Toolkit for Orca

Run Flutter apps, inspect widgets, read live logs and build locally in [Orca](https://orca.dev). Each workspace owns its Flutter session, so you can switch branches in separate worktrees without stopping either app. No VS Code or AI account required.

![Flutter Toolkit for Orca — Run. Debug. Inspect. Build.](assets/cover.webp)

[Install](#install) · [First run](#first-run) · [Flutter Logs](#flutter-logs) · [DevTools](#devtools) · [Build](#local-build) · [Tests](#tests) · [AI agents](#ai-agent-integration) · [Troubleshooting](#troubleshooting)

## Install

You need **Orca 1.4.259+**, a local Flutter project and a working Flutter SDK or FVM setup. Install [Flutter Toolkit from the Orca directory](https://orca.dev/plugins/sergionius/orca-flutter-toolkit), find it under **Settings → Plugins**, or run:

```sh
orca plugin install Sergionius/orca-flutter-toolkit
```

Review the permissions and follow Orca’s approval prompt. The worker runs as your OS user. It can start processes, read project files, run terminal commands and write launch configurations. Only use it in trusted workspaces.

Switching from Orca Flutter? Stop managed apps and builds and unload the old plugin first. The plugins share command names but not settings.

## First run

1. Open a local folder or Git worktree in Orca. Select **Flutter** in the right sidebar.
2. In **Run**, choose a package if the workspace has more than one. Select a configuration, device and mode. To start a simulator or emulator, expand **Emulators and platforms**.
3. Press **Run**. Edit a Dart widget and save it, or press **Reload**. The plugin waits for Flutter to confirm a reload or restart.
4. Open **Logs** to inspect the output, or use **↗** next to the trash button to open the full editor.

![Flutter Toolkit running the Atlas demo on an iPhone simulator with hot reload controls and recent output](docs/media/panel-run.png)

The gallery uses demonstration data. The controls above **Run · Build · Tests · Logs** stay available as you switch tabs. **Attach** connects to an existing app; **Rerun** repeats the last launch. Stop the app before reloading the plugin: the worker owns the process and cannot restore a session after it restarts.

| Where | What you can do |
| --- | --- |
| **Run → Tools** | Get packages or clean the selected project in one click. Expand **Project** for actions across packages, `build_runner`, `gen-l10n` and `dart doc`. |
| **Run → Emulators and platforms** | Pick a device, start an emulator, inspect installed Android images, prepare an AVD creation command or set a GPS preset. Adding a platform can change project files. |
| **Run → Tools → Native logs** | Read or stream native errors from the selected emulator. These may include other apps. They are separate from application logs and never sent to agents. |
| **Header → Packages** | Compare locked and available dependency versions, inspect advisories, add, upgrade or remove packages. Pub commands run in a terminal. |
| **Header → Problems** | Filter `dart analyze` results, open a source file, run Dart Fix or format code. |
| **Header → Settings** | Choose Flutter or FVM, configure save actions, set the interface language and manage local agent access. |

The three expandable Run sections remember their state independently per workspace. Collapsing one does not stop a running operation. Click the device in the status bar to cycle through devices.

## Flutter Logs

**Run output** previews the last 200 messages, up to 400 characters each. **Logs** shows all retained messages in one scrollable list. For large histories, select a row to read the full text. Search and copy use the full messages, not the previews.

![Flutter Logs showing a request, a formatted JSON response and a warning in the editor](docs/media/flutter-logs.webp)

Choose **Open logs in editor** (↗) in either view for live output in the main editor area. Scroll up to stop following, press **↓ Latest** to return to the bottom, or **Pause** while reading. Filter by level, toggle JSON formatting, open HTTP(S) links and copy matching messages with timestamps. The sidebar scrolls manually.

| Editor shortcut | Action |
| --- | --- |
| `Cmd/Ctrl+F` | Focus **Search logs** and select the current query. |
| `Esc` | Clear the search text and return focus to the log. |
| `Cmd/Ctrl+A` | Select the displayed log, or the query when editing it. |

**Clear** immediately clears the shared history, including what the CLI can read. It does not stop the app. A completed run can remain visible in the panel until the run or context changes. Each run keeps up to **2,000 messages or 2 MiB** in memory, whichever comes first. Individual messages are capped at 64 KiB. Oldest entries are evicted first.

Orca requires a file for a custom editor. `.dart_tool/Flutter Logs-*.flutterlogs` stores only a workspace/package fingerprint, never log content. If `flutter clean` removes it, reopen the editor from the sidebar.

Local logs show HTTP(S) addresses with user info and common credential parameters masked. Other sensitive content may remain. Review logs before sharing them.

## DevTools

Expand **Run → DevTools** to open Flutter Inspector, Performance, CPU Profiler, Memory, Network, Logging, App Size, Deep Links, DTD Tools or a package extension. **Widget tree** loads a read-only summary from the running app. Select a node to see its source location and open files inside the workspace.

![DevTools shortcuts and the running app’s widget tree with a source location](docs/media/devtools.webp)

- **Tools → Debug** provides debug paint, repaint rainbow, slow animations, baselines, performance overlay, platform and brightness overrides, screenshots and tree dumps.
- **Flutter: Open Sidebar** opens the Flutter DevTools sidebar beside your work. **Flutter: Start Widget Preview** opens a preview in its own tab.
- DevTools and Preview use embedded browser tabs, not the Flutter Logs editor. The plugin starts the local Dart Tooling Daemon and DevTools server and connects the app’s VM service. These processes stop with the worker.

## Local build

Stop the running app, select the launch configuration you want and open **Build**. Choose an artifact and press **Start build**. The available targets depend on the host and project: APK, Android App Bundle, IPA, iOS app, Web, macOS, Linux and Windows.

![Build panel with an Android App Bundle selected, signing checks and recent artifacts](docs/media/build.webp)

- Release checks inspect Android and iOS project settings for common signing problems. They do not read key passwords or prove store eligibility.
- Builds use the configuration’s working directory, environment, pre-launch task, target, flavor, Dart defines, build name and number. Device and debugger flags are ignored.
- **Recent builds** is scoped to the workspace and package. Select a past target to prepare another build with the **current** configuration, or open a verified artifact folder. Selecting a result does not run anything.
- Build history excludes raw logs and defines. The plugin does not upload or publish artifacts.

## Tests

**Tests → Run all tests** streams `flutter test --machine` into a tree of files, groups and cases. Select a test to inspect output, open its source or run matching cases in its file. Use **Rerun failed** after a fix.

![Test suite grouped by file and test group with durations and per-file line coverage](docs/media/tests.webp)

When `integration_test/` files are present, choose **Run host tests** or select a device and **Run integration tests**. Enable **Collect coverage** for a fresh LCOV report with line coverage by file.

## AI agent integration

A local agent or a shell script can inspect a managed session, follow application logs and request a hot reload or restart. The CLI uses a private Unix socket on **macOS and Linux**. No agent configuration, TCP listener or cloud service is required.

![A local Flutter Toolkit CLI session checking status, reading application logs and requesting a reload](docs/media/agents.webp)

### Connect a local client

Use Node.js 22.18+ with native TypeScript support. From a checkout of this repository, put the CLI on your `PATH` once. Loading a development plugin is not necessary.

```sh
git clone https://github.com/Sergionius/orca-flutter-toolkit.git
cd orca-flutter-toolkit
mkdir -p ~/.local/bin
ln -s "$PWD/bin/flutter-toolkit.ts" ~/.local/bin/flutter-toolkit
```

Start a debug app in Orca. In the **Flutter package**, run:

```sh
flutter-toolkit status --json
flutter-toolkit logs --since 5m --level error --tail 50
flutter-toolkit logs --follow
# Ctrl+C stops following, not the app.
flutter-toolkit refresh lib/widgets/header.dart --json
```

The client resolves the nearest `pubspec.yaml`. Use `--project /path/to/package` to target a different package explicitly. It never follows the active tab into another project. The CLI needs a live session, even if the panel still shows a completed run.

**Privacy:** local processes running as your user can access the bridge while it is enabled. The bridge replaces URLs with `[link]` and excludes native device logs. Application messages may still contain sensitive data. Disable `agentBridge` and relaunch the app to opt out.

<details>
<summary>CLI options, automation and Flutter Agent Refresh</summary>

```sh
flutter-toolkit logs
flutter-toolkit logs --tail 100
flutter-toolkit logs --since 10m --level warning
flutter-toolkit logs --tail 50 --follow --json
flutter-toolkit logs --project /path/to/package --tail 200 --json
flutter-toolkit reload
flutter-toolkit restart
flutter-toolkit refresh lib/widgets/header.dart lib/models/user.dart --json
```

- Plain `logs` returns the last 60 messages. `--since` accepts intervals such as `30s`, `5m`, `2h` or `1d`, measured from command start. Time and level (`info`, `warning`, `error`) are applied before `--tail` (1–2,000).
- `--follow` checks for new record IDs every 500 ms, reports gaps and stops when the session ends. It does not silently attach to a later run. Identical messages are preserved.
- `--json` returns one object, including `logs` and, for extended reads, structured records and history metadata. `--follow --json` emits NDJSON events for data, skipped history and completion.
- `refresh` takes explicit paths relative to the current directory or `--project`. It skips unrelated files, prefers restart for startup, DI, routing, models, generated code, assets and pubspec changes, and otherwise reloads Dart UI code. It does not inspect arbitrary diffs, run pub get or regenerate code. Restart resets app state. Use a fresh Run after native changes.
- Exit codes: `0` success or skipped, `2` usage, `3` no session, `6` failure.

The optional [Flutter Agent Refresh](https://github.com/Sergionius/flutter-agent-refresh) client can choose the operation after a Pi, Claude Code or Codex turn. It writes `.dart_tool/pi_flutter_refresh/request.json`. The plugin checks the request ID, age, package and mode, then replies under `responses` after Flutter responds. Only the signal directory is watched. Use one responder per project: close the VS Code workspace or disable its bridge when Orca manages the session. Do not schedule an extra CLI refresh for a turn already covered by automatic refresh.

</details>

## Configuration

### Flutter SDK and FVM

In `auto` mode, a `.fvmrc` or legacy `.fvm/fvm_config.json` in the project or a parent directory selects `fvm flutter` and `fvm dart`. Otherwise the plugin checks `flutterSdkPath`, `FLUTTER_ROOT`, `PATH` and conventional SDK locations. **Run → Tools → SDK info** shows SDK versions and the FVM pin.

### Launch configurations

The selected package’s `.vscode/launch.json` and `.vscode/tasks.json` work without VS Code. **Configuration** lists `dart` and `flutter` entries. The default runs `flutter run --machine` with the selected device and mode. Selections are stored per workspace and resolved again on launch.

Use **+** to add a profile or the pencil to edit, duplicate or remove one. **Show changes** previews the entire file before **Write file**. The editor refuses to overwrite a file changed on disk. It preserves unknown fields and other entries, but rewriting removes comments and trailing commas. `env` values are plain text: keep secrets out of shared configuration files.

<details>
<summary>Supported fields and pre-launch tasks</summary>

- `program`, `cwd` inside the workspace, `args`, `toolArgs`, `env`, `deviceId`, `flutterMode`, `request: attach` and string task arguments. Explicit target and device flags take precedence over configuration fields, then the panel device. Profile and Release commands override `flutterMode`.
- `${workspaceFolder}`, `${workspaceRoot}` and `${workspaceFolderBasename}` expand in paths, arguments and environment values. VS Code commands, inputs and task dependency graphs are not implemented.
- `preLaunchTask` matches a task `label`. A task without `command` is skipped. The task runs in its own shell with a 10-minute timeout. A nonzero exit cancels launch. Review project scripts before running or building.
- Arguments and environment variables go directly to the Flutter process. Invalid configuration files surface a parse error rather than falling back to a plain run.

</details>

### Settings and shortcuts

Open the gear in the Flutter header or use Orca’s plugin settings. The panel supports English and Russian.

| Setting | Default | Effect |
| --- | --- | --- |
| `agentBridge` | on | Expose the local session to clients running as your user. Applies on next launch. |
| `agentRefresh` | on | Handle Flutter Agent Refresh v1 requests during managed debug sessions. Requires `agentBridge`. |
| `hotReloadOnSave` | on | Reload or restart on explicit Dart saves inside the matching debug app. Autosave is excluded. |
| `formatOnSave` | off | Run `dart format` before an explicit save. |
| `sdkMode` | auto | `auto` follows the FVM pin; `fvm` forces FVM; `flutter` uses the SDK directly. |
| `flutterSdkPath` | empty | SDK root containing `bin/flutter`, not the executable. Ignored in FVM mode. |
| `panelLanguage` | auto | Follow Orca’s interface language or force `en` or `ru`. |

Type `Flutter` in the command palette. Use **Cmd** on macOS and **Ctrl** elsewhere with **Shift** and one of these keys: **X** Run, **L** Hot Reload, **K** Hot Restart, **S** Doctor, **U** Run Tests, **P** Create Project.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No project or device list | Open a local workspace with a Flutter SDK dependency in `pubspec.yaml`. Click **Check again** after creating the project. Discovery checks up to 500 directories, four levels deep, skipping hidden, generated and symlinked directories. |
| Flutter works in a terminal but not in Orca | Set `flutterSdkPath` to the SDK root or make FVM available to the worker. Run **Flutter: Run Flutter Doctor**. |
| Run is disabled | Select a device or start one under **Emulators and platforms**. Check for an active session or build. |
| CLI reports no session | Confirm the package root, enable `agentBridge`, then start a fresh Run. A completed run has no socket. |
| DevTools does not open | Use a local workspace and check the `orca` CLI. The plugin looks for `ORCA_CLI`, the macOS app bundle and `orca` on `PATH`. |
| App stops when editing plugin files | A development folder reloads the worker on file changes. Use an installed copy when testing an app. |

### Platform support and limits

Managed sessions, device discovery, FVM and DevTools require a local workspace, not SSH. The plugin provides Dart syntax highlighting, not a language server. Editor breakpoints, stepping, completions, hover, quick fixes, cursor-based commands, inline snippets and the Flutter Property Editor are not provided. Use DevTools for debugging. Create new files directly or through an agent.

Tested on macOS with multiple managed sessions, iOS Simulator, an Android emulator and a physical iPhone, confirmed reload and restart, local APK, App Bundle and Web builds, and emulator GPS. Windows and Linux builds, Windows `.bat` launchers, signed IPA export and a successful macOS build have not been verified. A macOS debug build encountered a deployment-target conflict in the test project.

## Development

From the repository root, install dependencies and run the checks:

```sh
npm ci
npm run typecheck
npm run check:architecture
npm run test:architecture
npm test
orca plugin check .
orca plugin validate .
orca plugin test .
```

`npm test` runs the worker suite without Orca. `orca plugin test .` also exercises the components panel. Tests include real Dart formatting, Flutter CLI output parsers and consistency checks for the manifest, worker and panel. `npm run typecheck:worker` and `npm run typecheck:panel` can run separately. Local `.orca/types/` declarations take precedence over the vendored Orca MIT types in `types/`.

Use `orca plugin dev load .` for local plugin development. Review the approval fingerprint Orca prints. Stop managed apps before changing plugin code. To leave development mode, run `orca plugin dev unload .`.

The worker entry point is `main.ts`, assembled in `src/composition.ts`. `src/panel.tsx` and `src/panel.check.ts` define the panel and its check scenarios. `bin/flutter-toolkit.ts` is the CLI. `scripts/check-architecture.mjs` enforces import boundaries between serializable contracts, pure domain code, application services, adapters and presentation. `orca plugin release-entry .` checks the committed install tree without publishing it.

## Credits and license

Flutter Toolkit is independently maintained by [Sergionius](https://github.com/Sergionius). It is based on [Orca Flutter by Tiago Danin and contributors](https://github.com/TiagoDanin/Orca-Flutter), with the original history and [MIT license](LICENSE) preserved.

- Dart grammar: [dart-lang/dart-syntax-highlight](https://github.com/dart-lang/dart-syntax-highlight), [BSD-3-Clause](syntaxes/dart-LICENSE.txt).

Flutter is a trademark of Google LLC. This community plugin is not affiliated with or endorsed by Google or Orca.
